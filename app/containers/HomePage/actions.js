import prefixer from '../../helpers/reducerPrefixer';
import { throwAlert } from '../Alerts/actions';
import {
  processMtpBuffer,
  processLocalBuffer,
} from '../../helpers/processBufferOutput';
import { isEmpty, undefinedOrNull } from '../../utils/funcs';
import { DEVICE_TYPE } from '../../enums';
import { log } from '../../utils/log';
import fileExplorerController from '../../data/file-explorer/controllers/FileExplorerController';
import { checkIf } from '../../utils/checkIf';
import { MTP_ERROR } from '../../enums/mtpError';
import { DEVICES_DEFAULT_PATH, DEVICES_LABEL } from '../../constants';
import { analyticsService } from '../../services/analytics';

const prefix = '@@Home';
const actionTypesList = [
  'SET_FOCUSSED_FILE_EXPLORER_DEVICE_TYPE',
  'SET_CURRENT_BROWSE_PATH',
  'SET_SORTING_DIR_LISTS',
  'SET_SELECTED_DIR_LISTS',
  'LIST_DIRECTORY',
  'SET_MTP_ERRORS',
  'SET_MTP_STATUS',
  'CHANGE_MTP_STORAGE',
  'SET_FILE_TRANSFER_CLIPBOARD',
  'SET_FILE_TRANSFER_PROGRESS',
  'CLEAR_FILE_TRANSFER',
  'CLEAR_FILE_TRANSFER_PROGRESS',
  'SET_FILES_DRAG',
  'CLEAR_FILES_DRAG',
];

export const actionTypes = prefixer(prefix, actionTypesList);

export function setFocussedFileExplorerDeviceType(data) {
  return {
    type: actionTypes.SET_FOCUSSED_FILE_EXPLORER_DEVICE_TYPE,
    payload: {
      ...data,
    },
  };
}

export function setSortingDirLists(data, deviceType) {
  return {
    type: actionTypes.SET_SORTING_DIR_LISTS,
    deviceType,
    payload: {
      ...data,
    },
  };
}

export function actionSetSelectedDirLists(data, deviceType) {
  return {
    type: actionTypes.SET_SELECTED_DIR_LISTS,
    deviceType,
    payload: {
      ...data,
    },
  };
}

export function setCurrentBrowsePath(path, deviceType) {
  return {
    type: actionTypes.SET_CURRENT_BROWSE_PATH,
    deviceType,
    payload: path,
  };
}

function actionListDirectory(data, deviceType, _) {
  return {
    type: actionTypes.LIST_DIRECTORY,
    deviceType,
    payload: {
      nodes: data ?? [],
      isLoaded: true,
    },
  };
}

export function getSelectedStorageIdFromState(state) {
  const selectedStorage = getSelectedStorage(state.mtpStoragesList);

  if (isEmpty(selectedStorage?.id)) {
    return null;
  }

  return parseInt(selectedStorage.id, 10);
}

export function getSelectedStorage(mtpStoragesList) {
  checkIf(mtpStoragesList, 'object');

  if (isEmpty(mtpStoragesList)) {
    return null;
  }

  const mtpStoragesListKeys = Object.keys(mtpStoragesList);

  for (let i = 0; i < mtpStoragesListKeys.length; i += 1) {
    const itemKey = mtpStoragesListKeys[i];

    if (mtpStoragesList[itemKey].selected) {
      return { id: itemKey, data: mtpStoragesList[itemKey] };
    }
  }

  return null;
}

/**
 * Keeps the storage which is selected, if it is still in the list. Otherwise
 * the selection of the list, which is its first storage, is returned as it is.
 */
function keepSelectedStorage(mtpStoragesList, selectedStorageId) {
  if (!mtpStoragesList[selectedStorageId]) {
    return mtpStoragesList;
  }

  return Object.fromEntries(
    Object.entries(mtpStoragesList).map(([id, storage]) => [
      id,
      { ...storage, selected: id === selectedStorageId },
    ])
  );
}

/** What the paths of the MTP pane belong to */
function getMtpLocation({ mtpDevice, mtpStoragesList }) {
  return {
    serialNumber: mtpDevice.info?.mtpDeviceInfo?.SerialNumber,
    storageId: getSelectedStorage(mtpStoragesList)?.id,
  };
}

export function disposeMtp({ deviceType, onSuccess, onError }) {
  return async (dispatch) => {
    checkIf(deviceType, 'string');
    checkIf(onSuccess, 'function');
    checkIf(onError, 'function');

    try {
      const { error, stderr, data } = await fileExplorerController.dispose({
        deviceType,
      });

      await new Promise((resolve) => {
        dispatch(
          churnMtpBuffer({
            deviceType,
            error,
            stderr,
            data,
            onSuccess: ({ _, __, data }) => {
              dispatch(actionSetMtpStatus({ info: {}, isAvailable: false }));
              dispatch(actionListDirectory([], deviceType));
              dispatch(actionSetSelectedDirLists({ selected: [] }, deviceType));
              dispatch(actionChangeMtpStorage({}));

              const _return = {
                error: null,
                stderr: null,
                data,
              };

              onSuccess(_return);

              return resolve(_return);
            },
            onError: ({ _, __, ___ }) => {
              const _return = {
                error,
                stderr,
                data: null,
              };

              onError(_return);

              return resolve(_return);
            },
          })
        );
      });
    } catch (e) {
      log.error(e);
    }
  };
}

/**
 * Marks the device as unavailable: the next refresh, or the next connection of
 * an USB device, will initialize it again.
 */
function markMtpUnavailable(getState) {
  return (dispatch) => {
    const { isAvailable, isLoading } = getState().Home.mtpDevice;

    if (isAvailable || isLoading) {
      dispatch(actionSetMtpStatus({ isAvailable: false, isLoading: false }));
    }
  };
}

// [ErrorDeviceChanged] has no message, as the device is usually initialized again
export function alertMtpDeviceChanged(alertOptions) {
  return throwAlert({
    message: `The connection to your ${
      DEVICES_LABEL[DEVICE_TYPE.mtp]
    } was lost. Refresh to try again.`,
    ...alertOptions,
  });
}

/**
 * Runs a step of the initialization. An error is shown once, and leaves the
 * device unavailable.
 *
 * @param {string} deviceType
 * @param {Object} initialStoragesList - storages in the store when the
 * initialization started
 * @param {function(): Promise<{error, stderr, data}>} read - reads the device
 * @param {function(data)} onSuccess
 * @param {function()} onDeviceChanged
 * @return {function(*): Promise<boolean>} whether the step succeeded
 */
function runMtpInitializationStep(
  { deviceType, initialStoragesList, read, onSuccess, onDeviceChanged },
  getState
) {
  return async (dispatch) => {
    let result;

    try {
      result = await read();
    } catch (e) {
      log.error(e);

      result = { error: e, stderr: MTP_ERROR.ErrorGeneral, data: null };
    }

    const { error, stderr, data } = result;
    const { mtpDevice, mtpStoragesList } = getState().Home;

    // the device is ready if another operation is using it, or if its storages
    // were listed by another initialization since the start of this one
    const isStillUsable =
      mtpDevice.isAvailable &&
      getSelectedStorage(mtpStoragesList) !== null &&
      (stderr === MTP_ERROR.ErrorMtpLockExists ||
        mtpStoragesList !== initialStoragesList);

    let isFailed = false;
    let isSuccessful = false;

    await dispatch(
      churnMtpBuffer({
        deviceType,
        error,
        stderr,
        data,
        onSuccess: () => {
          // [onSuccess] is also called for the errors without a message
          if (isFailed) {
            return;
          }

          onSuccess(data);
          isSuccessful = true;
        },
        onError: () => {
          isFailed = true;

          if (stderr === MTP_ERROR.ErrorDeviceChanged) {
            onDeviceChanged();
          }
        },
      })
    );

    if (!isSuccessful && !isStillUsable) {
      dispatch(markMtpUnavailable(getState));
    }

    return isSuccessful;
  };
}

/**
 * @param {number} [retries] - how many times it can start again on its own,
 * when the device changes before its files are listed
 */
export function initializeMtp(
  { filePath, ignoreHidden, deviceType, retries = 1 },
  getState
) {
  checkIf(deviceType, 'string');
  checkIf(filePath, 'string');
  checkIf(ignoreHidden, 'boolean');
  checkIf(getState, 'function');

  return async (dispatch) => {
    try {
      checkIf(getState().Home.mtpDevice, 'object');

      const previousLocation = getMtpLocation(getState().Home);
      const stepArgs = {
        deviceType,
        initialStoragesList: getState().Home.mtpStoragesList,
        onDeviceChanged: () => {
          if (retries < 1) {
            dispatch(alertMtpDeviceChanged());
          }
        },
      };

      dispatch(
        actionSetMtpStatus({
          isLoading: true,
        })
      );

      const isInitialized = await dispatch(initializeKalam(stepArgs, getState));

      if (!isInitialized) {
        return;
      }

      dispatch(
        actionSetMtpStatus({
          isLoading: true,
        })
      );

      const isStorageSelected = await dispatch(
        listKalamStorages(stepArgs, getState)
      );

      // another initialization may have failed since
      if (!isStorageSelected || !getState().Home.mtpDevice.isAvailable) {
        return;
      }

      dispatch(
        actionSetMtpStatus({
          isLoading: true,
        })
      );

      const location = getMtpLocation(getState().Home);
      const isStorageLeft =
        previousLocation.storageId &&
        (location.storageId !== previousLocation.storageId ||
          location.serialNumber !== previousLocation.serialNumber);

      dispatch(
        reloadDirList(
          {
            filePath: isStorageLeft
              ? DEVICES_DEFAULT_PATH[deviceType]
              : filePath,
            ignoreHidden,
            deviceType,
            initializations: retries,
          },
          getState
        )
      );
    } catch (e) {
      log.error(e);
    }
  };
}

function initializeKalam(stepArgs, getState) {
  const { deviceType } = stepArgs;

  return (dispatch) =>
    dispatch(
      runMtpInitializationStep(
        {
          ...stepArgs,
          read: () => fileExplorerController.initialize({ deviceType }),
          onSuccess: (data) => {
            const { serialNumber, storageId } = getMtpLocation(getState().Home);

            // another device was connected
            if (
              storageId &&
              data?.mtpDeviceInfo?.SerialNumber !== serialNumber
            ) {
              dispatch(leaveMtpStorage(deviceType, getState));
              dispatch(actionChangeMtpStorage({}));
            }

            dispatch(actionSetMtpStatus({ info: data }));

            analyticsService.sendDeviceInfo();
          },
        },
        getState
      )
    );
}

/** Resolves to whether a storage is selected */
function listKalamStorages(stepArgs, getState) {
  const { deviceType } = stepArgs;

  return async (dispatch) => {
    const isListed = await dispatch(
      runMtpInitializationStep(
        {
          ...stepArgs,
          read: () => fileExplorerController.listStorages({ deviceType }),
          onSuccess: (data) => {
            const { storageId } = getMtpLocation(getState().Home);
            const mtpStoragesList = keepSelectedStorage({ ...data }, storageId);

            if (storageId && !mtpStoragesList[storageId]) {
              dispatch(leaveMtpStorage(deviceType, getState));
            }

            dispatch(actionChangeMtpStorage(mtpStoragesList));
          },
        },
        getState
      )
    );

    if (!isListed) {
      return false;
    }

    if (getSelectedStorage(getState().Home.mtpStoragesList) === null) {
      dispatch(markMtpUnavailable(getState));

      return false;
    }

    return true;
  };
}

// Forgets the copied files, empties the pane and goes back to its root
export function leaveMtpStorage(deviceType, getState) {
  return (dispatch) => {
    if (getState().Home.fileTransfer.clipboard.source === deviceType) {
      dispatch(setFileTransferClipboard({ queue: [], source: null }));
    }

    dispatch(actionSetSelectedDirLists({ selected: [] }, deviceType));
    dispatch(actionListDirectory([], deviceType));
    dispatch(
      setCurrentBrowsePath(DEVICES_DEFAULT_PATH[deviceType], deviceType)
    );
  };
}

export function actionChangeMtpStorage({ ...data }) {
  return {
    type: actionTypes.CHANGE_MTP_STORAGE,
    payload: data,
  };
}

/**
 *
 * @param args {isAvailable, error, isLoading, info}
 * @return {{payload: {}, type: *}}
 */
export function actionSetMtpStatus({ ...args }) {
  return {
    type: actionTypes.SET_MTP_STATUS,
    payload: args,
  };
}

// This is the main entry point of data received from the MTP kernel.
// The data received here undergoes processing and the neccessary actions are taken accordingly
// Nothing is done with the data when [isIgnored] returns true once it is processed
// The type of the error decides whether it is shown, unless [isAlertShown] is set
// [alertOptions] are added to the alert
export function churnMtpBuffer({
  deviceType,
  error,
  stderr,
  data,
  isIgnored = () => false,
  isAlertShown,
  alertOptions,
  onSuccess,
  onError,
}) {
  checkIf(onSuccess, 'function');

  return async (dispatch) => {
    try {
      const {
        mtpStatus,
        error: mtpError,
        throwAlert: mtpThrowAlert,
        logError: mtpLogError,
        reportError: mtpReportError,
      } = await processMtpBuffer({ error, stderr });

      if (isIgnored()) {
        return;
      }

      dispatch(
        actionSetMtpStatus({
          isAvailable: mtpStatus,
          error: stderr,
          isLoading: false,
        })
      );

      if (!mtpStatus) {
        dispatch(actionListDirectory([], deviceType));
        dispatch(actionSetSelectedDirLists({ selected: [] }, deviceType));

        if (onError) {
          onError({ error, stderr, data: null });
        }
      }

      if (mtpError) {
        log.error(
          mtpError,
          'churnMtpBuffer.mtpError',
          mtpLogError,
          true,
          mtpReportError === true,
          false
        );
        log.error(error, 'churnMtpBuffer.error', true, true);
        log.error(stderr, 'churnMtpBuffer.stderr', true, true);

        if (isAlertShown ?? mtpThrowAlert) {
          dispatch(
            throwAlert({ message: mtpError.toString(), ...alertOptions })
          );
        }

        return;
      }

      return onSuccess({ error: null, stderr: null, data });
    } catch (e) {
      log.error(e);
    }
  };
}

// this is the main entry point of data received from the local disk file actions.
// the data received here undergoes processing and the neccessary actions are taken accordingly
// The type of the error decides whether it is shown, unless [isAlertShown] is set
export function churnLocalBuffer({
  _,
  error,
  stderr,
  data,
  isAlertShown,
  onSuccess,
  onError,
}) {
  return (dispatch) => {
    try {
      const {
        error: localError,
        throwAlert: localThrowAlert,
        logError: localLogError,
      } = processLocalBuffer({ error, stderr });

      if (localError) {
        log.error(localError, 'churnLocalBuffer', localLogError);

        if (isAlertShown ?? localThrowAlert) {
          dispatch(throwAlert({ message: localError.toString() }));
        }

        if (onError) {
          onError({ error, stderr, data: null });
        }

        return false;
      }

      checkIf(onSuccess, 'function');

      onSuccess({ error: null, stderr: null, data });
    } catch (e) {
      log.error(e);
    }
  };
}

export function listDirectory(
  { filePath, ignoreHidden, isAlertShown, onError, onSuccess },
  deviceType,
  getState
) {
  checkIf(filePath, 'string');
  checkIf(ignoreHidden, 'boolean');
  checkIf(getState, 'function');

  try {
    switch (deviceType) {
      case DEVICE_TYPE.local:
        return async (dispatch) => {
          const {
            error: localError,
            stderr: localStderr,
            data: localData,
          } = await fileExplorerController.listFiles({
            deviceType,
            filePath,
            ignoreHidden,
            storageId: null,
          });

          if (localError) {
            log.error(localError, 'listDirectory -> listFiles');

            dispatch(
              churnLocalBuffer({
                deviceType,
                error: localError,
                stderr: localStderr,
                data: localData,
                isAlertShown,
                onSuccess: () => {},
              })
            );

            return;
          }

          dispatch(actionListDirectory(localData, deviceType), getState);
          dispatch(setCurrentBrowsePath(filePath, deviceType));
          dispatch(actionSetSelectedDirLists({ selected: [] }, deviceType));
        };

      case DEVICE_TYPE.mtp:
        return async (dispatch) => {
          const storageId = getSelectedStorageIdFromState(getState().Home);

          if (undefinedOrNull(storageId)) {
            dispatch(actionSetMtpStatus({ isLoading: false }));

            return;
          }

          const { error, stderr, data } =
            await fileExplorerController.listFiles({
              deviceType,
              filePath,
              ignoreHidden,
              storageId,
            });

          return dispatch(
            churnMtpBuffer({
              deviceType,
              error,
              stderr,
              data,
              isIgnored: () =>
                getSelectedStorageIdFromState(getState().Home) !== storageId,
              isAlertShown,
              onSuccess: ({ error, stderr, data }) => {
                dispatch(actionListDirectory(data, deviceType), getState);
                dispatch(
                  actionSetSelectedDirLists({ selected: [] }, deviceType)
                );
                dispatch(setCurrentBrowsePath(filePath, deviceType));

                if (onSuccess) {
                  onSuccess({ error, stderr, data });
                }
              },

              onError: ({ error, stderr, data }) => {
                if (onError) {
                  onError({ error, stderr, data });
                }
              },
            })
          );
        };

      default:
        break;
    }
  } catch (e) {
    log.error(e);
  }
}

/**
 * @param {number} [initializations] - how many times the device can be
 * initialized to list its files
 */
export function reloadDirList(
  { filePath, ignoreHidden, deviceType, initializations = 2 },
  getState
) {
  checkIf(deviceType, 'inObjectValues', DEVICE_TYPE);
  checkIf(filePath, 'string');
  checkIf(ignoreHidden, 'boolean');
  checkIf(getState, 'function');

  const { mtpDevice } = getState().Home;

  checkIf(mtpDevice, 'object');

  return (dispatch) => {
    switch (deviceType) {
      case DEVICE_TYPE.local:
        return dispatch(
          listDirectory({ filePath, ignoreHidden }, deviceType, getState)
        );

      case DEVICE_TYPE.mtp:
        dispatch(
          actionSetMtpStatus({
            isLoading: true,
          })
        );

        // if mtpdevice is available then list directory
        if (mtpDevice.isAvailable) {
          return dispatch(
            listDirectory(
              {
                filePath,
                ignoreHidden,
                onError: ({ stderr }) => {
                  // if device was changed then reinitialize the mtp
                  if (stderr === MTP_ERROR.ErrorDeviceChanged) {
                    dispatch(
                      initializations > 0
                        ? initializeMtp(
                            {
                              filePath,
                              ignoreHidden,
                              deviceType,
                              retries: initializations - 1,
                            },
                            getState
                          )
                        : alertMtpDeviceChanged()
                    );
                  }
                },
                onSuccess: () => {},
              },
              deviceType,
              getState
            )
          );
        }

        // if the mtp was not previously initialized then initialize it
        return dispatch(
          initializeMtp(
            {
              filePath,
              ignoreHidden,
              deviceType,
            },
            getState
          )
        );

      default:
        break;
    }
  };
}

export function setFileTransferClipboard({ ...data }) {
  return {
    type: actionTypes.SET_FILE_TRANSFER_CLIPBOARD,
    payload: {
      ...data,
    },
  };
}

export function setFileTransferProgress({ ...data }) {
  return {
    type: actionTypes.SET_FILE_TRANSFER_PROGRESS,
    payload: {
      ...data,
    },
  };
}

export function clearFileTransfer() {
  return {
    type: actionTypes.CLEAR_FILE_TRANSFER,
  };
}

// the copied files are kept, unlike with [clearFileTransfer]
export function clearFileTransferProgress() {
  return {
    type: actionTypes.CLEAR_FILE_TRANSFER_PROGRESS,
  };
}

export function setFilesDrag({ ...data }) {
  return {
    type: actionTypes.SET_FILES_DRAG,
    payload: {
      ...data,
    },
  };
}

export function clearFilesDrag() {
  return {
    type: actionTypes.CLEAR_FILES_DRAG,
  };
}

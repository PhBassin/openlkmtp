import omitLodash from 'lodash/omit';
import prefixer from '../../helpers/reducerPrefixer';
import { settingsStorage } from '../../helpers/storageHelper';
import { initialState } from './reducers';
import { analyticsService } from '../../services/analytics';
import { EVENT_TYPE } from '../../enums/events';

const prefix = '@@Settings';
const actionTypesList = [
  'TOGGLE_SETTINGS',
  'FRESH_INSTALL',
  'SET_ONBOARDING',
  'HIDE_HIDDEN_FILES',
  'FILE_EXPLORER_LISTING_TYPE',
  'SET_FILES_PREPROCESSING_BEFORE_TRANSFER',
  'COMMON_SETTINGS',
  'COPY_JSON_FILE_TO_SETTINGS',
];

const excludeItemsFromSettingsFile = ['toggleSettings'];

export const actionTypes = prefixer(prefix, actionTypesList);

export function toggleSettings(data) {
  const dialogStatus = data ? 'OPEN' : 'CLOSE';

  analyticsService.sendEvent(
    EVENT_TYPE[`TOOLBAR_SETTINGS_DIALOG_${dialogStatus}`],
    {}
  );

  return {
    type: actionTypes.TOGGLE_SETTINGS,
    payload: data,
  };
}

export function freshInstall({ ...data }, getState) {
  const { isFreshInstall } = data;

  return (dispatch) => {
    dispatch({
      type: actionTypes.FRESH_INSTALL,
      payload: isFreshInstall,
    });

    dispatch(copySettingsToJsonFile(getState));

    analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
      key: 'isFreshInstall',
      value: isFreshInstall,
    });
  };
}

export function setOnboarding({ ...data }, getState) {
  return (dispatch) => {
    dispatch({
      type: actionTypes.SET_ONBOARDING,
      payload: data,
    });

    dispatch(copySettingsToJsonFile(getState));

    analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
      key: 'onboarding',
      value: data,
    });
  };
}

export function hideHiddenFiles({ ...data }, deviceType, getState) {
  const { value } = data;

  return (dispatch) => {
    dispatch({
      type: actionTypes.HIDE_HIDDEN_FILES,
      deviceType,
      payload: value,
    });

    dispatch(copySettingsToJsonFile(getState));

    analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
      key: 'hideHiddenFiles',
      value,
      deviceType,
    });
  };
}

export function setFilesPreprocessingBeforeTransfer({ ...data }, getState) {
  const { value, direction } = data;

  return (dispatch) => {
    dispatch({
      type: actionTypes.SET_FILES_PREPROCESSING_BEFORE_TRANSFER,
      deviceType: null,
      payload: { value, direction },
    });

    dispatch(copySettingsToJsonFile(getState));

    analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
      key: 'filesPreprocessingBeforeTransfer',
      value,
      direction,
    });
  };
}

export function fileExplorerListingType({ ...data }, deviceType, getState) {
  const { value } = data;

  return (dispatch) => {
    dispatch({
      type: actionTypes.FILE_EXPLORER_LISTING_TYPE,
      deviceType,
      payload: value,
    });

    dispatch(copySettingsToJsonFile(getState));

    analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
      key: 'fileExplorerListingType',
      value,
      deviceType,
    });
  };
}

// @param [key]: settings key name
// @param [value]: settings value
export function setCommonSettings({ key, value }, deviceType, getState) {
  if (typeof initialState[key] === 'undefined') {
    throw new Error(`invalid settings key: ${key}`);
  }

  return async (dispatch) => {
    if (key === 'enableAnalytics' && !value) {
      // if the [key] == [enableAnalytics] and it is toggled on, report it
      analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
        key,
        value,
        isCommonSettings: true,
        deviceType,
      });
    }

    dispatch({
      type: actionTypes.COMMON_SETTINGS,
      deviceType,
      payload: {
        key,
        value,
      },
    });

    dispatch(copySettingsToJsonFile(getState));

    // if the [key] == [enableAnalytics] and it is toggled off, report it
    // log for all other keys
    // note: if [enableAnalytics] is false then reporting is automatically disabled by [AnalyticsService] itself.
    if (key !== 'enableAnalytics' || (key === 'enableAnalytics' && value)) {
      analyticsService.sendEvent(EVENT_TYPE.TOOLBAR_SETTINGS_CHANGE, {
        key,
        value,
        isCommonSettings: true,
        deviceType,
      });
    }
  };
}

export function copySettingsToJsonFile(getState) {
  return (_) => {
    const settingsState = getState().Settings ? getState().Settings : {};
    const filteredSettings = omitLodash(
      settingsState,
      excludeItemsFromSettingsFile
    );

    settingsStorage.setAll({ ...filteredSettings });
  };
}

export function copyJsonFileToSettings({ ...data }) {
  return {
    type: actionTypes.COPY_JSON_FILE_TO_SETTINGS,
    payload: {
      ...data,
    },
  };
}

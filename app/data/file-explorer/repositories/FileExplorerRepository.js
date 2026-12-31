import { FileExplorerLocalDataSource } from '../data-sources/FileExplorerLocalDataSource';
import { FileExplorerKalamDataSource } from '../data-sources/FileExplorerKalamDataSource';
import { DEVICE_TYPE } from '../../../enums';
import { checkIf } from '../../../utils/checkIf';

export class FileExplorerRepository {
  constructor() {
    this.localDataSource = new FileExplorerLocalDataSource();
    this.kalamMtpDataSource = new FileExplorerKalamDataSource();
  }

  /**
   * description - Single place where the data source is chosen from the device
   * type, then the matching handler is called with it.
   *
   * - MTP device: `handlers.mtp(kalamMtpDataSource)`
   * - any other device: `handlers.local(localDataSource)`
   *
   * A missing local handler throws an "unimplemented" Error for `methodName`.
   *
   * @param {string} methodName - used in the "unimplemented" message
   * @param {string} deviceType
   * @param {{mtp: function, local?: function}} handlers
   * @return {*} the value returned by the selected handler
   */
  _route(methodName, deviceType, handlers) {
    if (deviceType === DEVICE_TYPE.mtp) {
      return handlers.mtp(this.kalamMtpDataSource);
    }

    if (!handlers.local) {
      throw new Error(
        `${methodName} for deviceType=DEVICE_TYPE.local is unimplemented`
      );
    }

    return handlers.local(this.localDataSource);
  }

  /**
   * description - Initialize
   *
   * @return {Promise<{data: object, error: string|null, stderr: string|null}>}
   */
  async initialize({ deviceType }) {
    checkIf(deviceType, 'string');

    return this._route('initialize', deviceType, {
      mtp: (dataSource) => dataSource.initialize(),
    });
  }

  /**
   * description - Dispose
   *
   * @return {Promise<{data: object, error: string|null, stderr: string|null}>}
   */
  async dispose({ deviceType }) {
    checkIf(deviceType, 'string');

    return this._route('dispose', deviceType, {
      mtp: (dataSource) => dataSource.dispose(),
    });
  }

  /**
   * description - Fetch storages
   *
   * @return {Promise<{data: object|boolean, error: string|null, stderr: string|null}>}
   */
  async listStorages({ deviceType }) {
    return this._route('listStorages', deviceType, {
      mtp: (dataSource) => dataSource.listStorages(),
    });
  }

  /**
   * description - Fetch files in the path
   *
   * @param deviceType
   * @param filePath
   * @param ignoreHidden
   * @param storageId
   * @return {Promise<{data: array|null, error: string|null, stderr: string|null}>}
   */
  async listFiles({ deviceType, filePath, ignoreHidden, storageId }) {
    return this._route('listFiles', deviceType, {
      mtp: (dataSource) => {
        checkIf(storageId, 'number');

        return dataSource.listFiles({ filePath, ignoreHidden, storageId });
      },
      local: (dataSource) => dataSource.listFiles({ filePath, ignoreHidden }),
    });
  }

  /**
   * description - Rename a file
   *
   * @param deviceType
   * @param filePath
   * @param newFilename
   * @param storageId
   * @return {Promise<{data: null|boolean, error: string|null, stderr: string|null}>}
   */
  async renameFile({ deviceType, filePath, newFilename, storageId }) {
    return this._route('renameFile', deviceType, {
      mtp: (dataSource) => {
        checkIf(storageId, 'number');

        return dataSource.renameFile({ filePath, newFilename, storageId });
      },
      local: (dataSource) => dataSource.renameFile({ filePath, newFilename }),
    });
  }

  /**
   * description - Delete files
   *
   * @param deviceType
   * @param fileList
   * @param storageId
   * @return {Promise<{data: null|boolean, error: string|null, stderr: string|null}>}
   */
  async deleteFiles({ deviceType, fileList, storageId }) {
    return this._route('deleteFiles', deviceType, {
      mtp: (dataSource) => {
        checkIf(storageId, 'number');

        return dataSource.deleteFiles({ fileList, storageId });
      },
      local: (dataSource) => dataSource.deleteFiles({ fileList }),
    });
  }

  /**
   * description - Create a directory
   *
   * @param deviceType
   * @param filePath
   * @param storageId
   * @return {Promise<{data: null|boolean, error: string|null, stderr: string|null}>}
   */
  async makeDirectory({ deviceType, filePath, storageId }) {
    return this._route('makeDirectory', deviceType, {
      mtp: (dataSource) => {
        checkIf(storageId, 'number');

        return dataSource.makeDirectory({ filePath, storageId });
      },
      local: (dataSource) => dataSource.makeDirectory({ filePath }),
    });
  }

  /**
   * description - Check if files exist
   *
   * @param {string} deviceType
   * @param {[string]} fileList
   * @param {string} storageId
   * @return {Promise<boolean>}
   */
  async filesExist({ deviceType, fileList, storageId }) {
    return this._route('filesExist', deviceType, {
      mtp: (dataSource) => {
        checkIf(storageId, 'number');

        return dataSource.filesExist({ fileList, storageId });
      },
      local: (dataSource) => dataSource.filesExist({ fileList }),
    });
  }

  /**
   * description - Find the symlinks among local files and in their subfolders
   *
   * @param {[string]} fileList
   * @return {Promise<{data: [{path: string, name: string}], error: null, stderr: null}>}
   */
  async findSymlinks({ fileList }) {
    return this.localDataSource.findSymlinks({ fileList });
  }

  /**
   * description - Upload or download files from MTP device to local or vice versa
   *
   * @param {string} deviceType
   * @param {string} destination
   * @param {'upload'|'download'} direction
   * @param {[string]} fileList
   * @param {string} storageId
   * @param {errorCallback} onError
   * @param {progressCallback} onProgress
   * @param {preprocessCallback} onPreprocess
   * @param {completedCallback} onCompleted
   *
   * @return
   */
  transferFiles({
    deviceType,
    destination,
    fileList,
    direction,
    storageId,
    onError,
    onPreprocess,
    onProgress,
    onCompleted,
  }) {
    // Not async: errors are thrown synchronously, as before.
    return this._route('transferFiles', deviceType, {
      mtp: (dataSource) => {
        checkIf(storageId, 'number');
        checkIf(onPreprocess, 'function');

        return dataSource.transferFiles({
          deviceType,
          destination,
          fileList,
          direction,
          storageId,
          onError,
          onProgress,
          onCompleted,
          onPreprocess,
        });
      },
    });
  }

  /**
   * description: fetch the data for generating bug/error reports
   *
   * @param {string} deviceType
   * @return {Promise<{data: string|null, error: string|null, stderr: string|null}>}
   */
  async fetchDebugReport({ deviceType }) {
    return this._route('fetchDebugReport', deviceType, {
      mtp: (dataSource) => dataSource.fetchDebugReport(),
    });
  }
}

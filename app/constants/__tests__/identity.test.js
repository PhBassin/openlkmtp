/**
 * The app has its own identity: it must neither share its data directory, nor
 * look for its updates, with the original OpenMTP project.
 */
import builderConfig from '../../../electron-builder-config';
import pkg from '../../../package.json';
import { APP_BUNDLE_ID } from '../meta';

describe('app identity', () => {
  it('uses the same bundle id for the packaged app and its data directory', () => {
    expect(builderConfig().appId).toBe(APP_BUNDLE_ID);
  });

  it('looks for its updates in the repository of package.json', () => {
    const [{ owner, repo }] = builderConfig().publish;

    expect(pkg.repository.url).toBe(
      `git+https://github.com/${owner}/${repo}.git`
    );
  });
});

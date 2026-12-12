import { newIssueUrl } from '../generateErrorReport';

jest.mock('../../constants/meta', () => ({
  APP_GITHUB_ISSUES_URL: 'https://github.com/owner/repo/issues',
  APP_NAME: 'MyApp',
  APP_VERSION: '1.2.3',
}));

describe('newIssueUrl', () => {
  it('opens a prefilled GitHub issue that names the report file', () => {
    const url = new URL(newIssueUrl('my report.log.gz'));

    expect(url.origin + url.pathname).toBe(
      'https://github.com/owner/repo/issues/new'
    );
    expect(url.searchParams.get('title')).toBe('Bug report for MyApp 1.2.3');
    expect(url.searchParams.get('body')).toContain('"my report.log.gz"');
    expect(url.searchParams.get('body')).toContain('This issue is public');
  });
});

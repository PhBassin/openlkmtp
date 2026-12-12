import {
  APP_GITHUB_ISSUES_URL,
  APP_NAME,
  APP_VERSION,
} from '../constants/meta';

export const newIssueUrl = (zippedLogFileBaseName) => {
  const title = `Bug report for ${APP_NAME} ${APP_VERSION}`;
  const body = `Describe the problem and the steps to reproduce it:



Attach the error report file "${zippedLogFileBaseName}", which is in your Desktop folder. This issue is public: check the content of the file before attaching it.`;

  return `${APP_GITHUB_ISSUES_URL}/new?title=${encodeURIComponent(
    title
  )}&body=${encodeURIComponent(body)}`;
};

export const reportGenerateError = `Error report generation failed. Try again!`;

export const REPORT_BUGS_PAGE_TITLE = `Report Bugs`;

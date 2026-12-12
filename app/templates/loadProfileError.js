import {
  APP_GITHUB_ISSUES_URL,
  APP_NAME,
  APP_VERSION,
} from '../constants/meta';

export const loadProfileErrorHtml = `
        <html lang="en-gb">
          <body>
              <h3>Unable to load profile files. Please restart the app. </h3>
              <p>If the problem persists, report it for ${APP_NAME} ${APP_VERSION} on <a href="${APP_GITHUB_ISSUES_URL}">${APP_GITHUB_ISSUES_URL}</a></p>
          </body>
        </html>
      `;

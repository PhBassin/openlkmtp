import React, { Component } from 'react';
import { withStyles } from '@material-ui/core/styles';
import Typography from '@material-ui/core/Typography';
import { connect } from 'react-redux';
import { bindActionCreators } from 'redux';
import { Helmet } from 'react-helmet';
import {
  APP_GITHUB_ISSUES_URL,
  APP_NAME,
  APP_TITLE,
  AUTHOR_NAME,
} from '../../constants/meta';
import { openExternalUrl } from '../../utils/url';
import { resetOverFlowY } from '../../utils/styleResets';
import { PRIVACY_POLICY_PAGE_TITLE } from '../../templates/privacyPolicyPage';
import { styles } from './styles';
import { PATHS } from '../../constants/paths';

class PrivacyPolicyPage extends Component {
  UNSAFE_componentWillMount() {
    resetOverFlowY();
  }

  render() {
    const { classes: styles } = this.props;

    return (
      <div className={styles.root}>
        <Helmet titleTemplate={`%s - ${APP_TITLE}`}>
          <title>{PRIVACY_POLICY_PAGE_TITLE}</title>
        </Helmet>
        <Typography variant="h5" className={styles.heading}>
          Privacy policy for {APP_NAME}
        </Typography>
        <div className={styles.body}>
          <p>
            <span>Effective date: December 12, 2026</span>
          </p>
          <p>
            <span>
              {APP_NAME} is an open source app maintained by {AUTHOR_NAME}. It
              is an independent fork of OpenMTP, created by Ganesh Rathinavel.
              It is provided at no cost and is intended for use as is.
            </span>
          </p>
          <p>
            <span>
              <strong>Data Collection</strong>
            </span>
          </p>
          <p>
            <span>
              {APP_NAME} does not collect nor send any usage statistics, crash
              reports or personal data.
            </span>
          </p>
          <p>
            <span>
              <strong>Data Stored On Your Computer</strong>
            </span>
          </p>
          <p>
            <span>
              Your settings and the error logs are stored in the &quot;
              {PATHS.profileDir}&quot; folder. The logs may contain file names,
              details about the connected device, your macOS version and a
              random identifier of this installation. They never leave your
              computer unless you share them.
            </span>
          </p>
          <p>
            <span>
              <strong>Bug Reports</strong>
            </span>
          </p>
          <p>
            <span>
              &quot;Help&quot; &gt; &quot;Report Bugs&quot; saves a compressed
              copy of the logs in your Desktop folder and opens a new GitHub
              issue in your browser. Nothing is attached automatically. GitHub
              issues are public: check the content of the file before attaching
              it.
            </span>
          </p>
          <p>
            <span>
              <strong>Internet Activity</strong>
            </span>
          </p>
          <p>
            <span>
              The app contacts GitHub.com to check for updates, to download them
              and to determine whether an internet connection is available. You
              may turn the update checks off in &quot;Settings&quot;. The update
              requests include a random identifier, created by the update
              library for this installation and separate from the one in the
              logs. GitHub&#39;s privacy statement applies to these
              requests:&nbsp;
              <a
                onClick={(events) => {
                  openExternalUrl(
                    'https://docs.github.com/site-policy/privacy-policies/github-privacy-statement',
                    events
                  );
                }}
              >
                https://docs.github.com/site-policy/privacy-policies/github-privacy-statement
              </a>
            </span>
          </p>
          <p>
            <span>
              The links of the app open other sites, which have their own
              privacy policies.
            </span>
          </p>
          <p>
            <span>
              <strong>Contact</strong>
            </span>
          </p>
          <p>
            <span>
              If you have any questions about this policy, please open an
              issue:&nbsp;
              <a
                onClick={(events) => {
                  openExternalUrl(APP_GITHUB_ISSUES_URL, events);
                }}
              >
                {APP_GITHUB_ISSUES_URL}
              </a>
            </span>
          </p>
        </div>
      </div>
    );
  }
}

const mapDispatchToProps = (dispatch, __) => bindActionCreators({}, dispatch);

const mapStateToProps = (_, __) => {
  return {};
};

export default connect(
  mapStateToProps,
  mapDispatchToProps
)(withStyles(styles)(PrivacyPolicyPage));

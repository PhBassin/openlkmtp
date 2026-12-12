const noop = async () => {};

/**
 * This app sends no usage statistics. The service is kept as a no-op so that the
 * places where events are raised stay identified, should telemetry ever be needed.
 */
export const analyticsService = {
  init: noop,
  sendEvent: noop,
  sendDeviceInfo: noop,
};

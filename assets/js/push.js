(function (window, document) {
  'use strict';

  var config = window.BEFIT_CONFIG;
  var Api = window.BefitApi;
  var I18n = window.BefitI18n;

  var TOKEN_KEY = 'befit_push_token';
  var PENDING_ROUTE_KEY = 'befit_pending_push_route';
  var listenersReady = false;
  var routeHandler = null;

  function plugin() {
    if (!config || !config.IS_NATIVE || !window.Capacitor || !window.Capacitor.Plugins) {
      return null;
    }

    return window.Capacitor.Plugins.PushNotifications || null;
  }

  function language() {
    if (I18n && typeof I18n.language === 'function') {
      return I18n.language();
    }

    return config && config.LANGUAGE === 'el' ? 'el' : 'en';
  }

  function platform() {
    return config && config.PLATFORM === 'ios' ? 'ios' : 'android';
  }

  function safeRoute(value) {
    var route = typeof value === 'string' ? value.trim() : '';

    if (!/^#\/(bookings|schedule|payments|notifications)(?:\?|$)/.test(route)) {
      return '';
    }

    return route;
  }

  function storePendingRoute(route) {
    route = safeRoute(route);
    if (!route) return;
    sessionStorage.setItem(PENDING_ROUTE_KEY, route);
  }

  function takePendingRoute() {
    var route = safeRoute(sessionStorage.getItem(PENDING_ROUTE_KEY) || '');
    sessionStorage.removeItem(PENDING_ROUTE_KEY);
    return route;
  }

  function dispatchRoute(route) {
    route = safeRoute(route);
    if (!route) return;

    if (typeof routeHandler === 'function') {
      var handled = routeHandler(route);
      if (handled !== false) {
        return;
      }
    }

    storePendingRoute(route);
  }

  function extractRoute(notification) {
    var data = notification && notification.data ? notification.data : {};
    return safeRoute(data.route || '');
  }

  function markNotificationRead(notification) {
    var data = notification && notification.data ? notification.data : {};
    var notificationId = parseInt(data.notification_id, 10);

    if (!notificationId || !Api || !Api.getToken()) {
      return;
    }

    Api.patch('/notifications/' + notificationId + '/read', {}).catch(function () {
      /* Deep-link navigation must not fail because read-state sync failed. */
    });
  }

  async function syncToken(token) {
    token = String(token || '').trim();

    if (!token || !Api || !Api.getToken()) {
      return false;
    }

    await Api.post(
      '/profile/push-devices',
      {
        token: token,
        platform: platform(),
        language: language()
      },
      { timeout: 20000 }
    );

    localStorage.setItem(TOKEN_KEY, token);
    return true;
  }

  async function init() {
    var PushNotifications = plugin();

    if (!PushNotifications || listenersReady) {
      return !!PushNotifications;
    }

    listenersReady = true;

    await PushNotifications.addListener(
      'registration',
      function (token) {
        syncToken(token && token.value ? token.value : '').catch(function (error) {
          if (window.console && console.warn) {
            console.warn('[BE-FIT PUSH] Token sync failed.', error);
          }
        });
      }
    );

    await PushNotifications.addListener(
      'registrationError',
      function (error) {
        if (window.console && console.warn) {
          console.warn('[BE-FIT PUSH] Registration failed.', error);
        }
      }
    );

    await PushNotifications.addListener(
      'pushNotificationReceived',
      function (notification) {
        document.dispatchEvent(
          new CustomEvent('befit:push-received', {
            detail: notification || {}
          })
        );
      }
    );

    await PushNotifications.addListener(
      'pushNotificationActionPerformed',
      function (action) {
        var notification = action && action.notification ? action.notification : null;
        var route = extractRoute(notification);

        markNotificationRead(notification);

        if (route) {
          dispatchRoute(route);
        }
      }
    );

    return true;
  }

  async function registerForCurrentUser() {
    var PushNotifications = plugin();

    if (!PushNotifications || !Api || !Api.getToken()) {
      return false;
    }

    await init();

    var permission = await PushNotifications.checkPermissions();

    if (permission.receive === 'prompt') {
      permission = await PushNotifications.requestPermissions();
    }

    if (permission.receive !== 'granted') {
      return false;
    }

    await PushNotifications.register();
    return true;
  }

  async function unregisterCurrentUser() {
    if (config && !config.IS_NATIVE) {
      try {
        await disableWebPush();
      } catch (error) {
        console.warn('[BE-FIT WEB PUSH] Logout cleanup failed.');
      }

      sessionStorage.removeItem(PENDING_ROUTE_KEY);
      return;
    }
    var PushNotifications = plugin();
    var token = localStorage.getItem(TOKEN_KEY) || '';

    if (token && Api && Api.getToken()) {
      try {
        await Api.delete(
          '/profile/push-devices',
          { token: token },
          { timeout: 10000 }
        );
      } catch (error) {
        if (window.console && console.warn) {
          console.warn('[BE-FIT PUSH] Backend unregister failed.', error);
        }
      }
    }

    if (PushNotifications) {
      try {
        await PushNotifications.unregister();
      } catch (error) {
        if (window.console && console.warn) {
          console.warn('[BE-FIT PUSH] Native unregister failed.', error);
        }
      }
    }

    localStorage.removeItem(TOKEN_KEY);
  }

  async function clearAfterAccountDeletion() {
    if (config && !config.IS_NATIVE) {
      try {
        await disableWebPush();
      } catch (error) {
        console.warn('[BE-FIT WEB PUSH] Account cleanup failed.');
      }

      sessionStorage.removeItem(PENDING_ROUTE_KEY);
      return;
    }
    var PushNotifications = plugin();

    if (PushNotifications) {
      try {
        await PushNotifications.unregister();
      } catch (error) {
        if (window.console && console.warn) {
          console.warn('[BE-FIT PUSH] Native cleanup after account deletion failed.', error);
        }
      }
    }

    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(PENDING_ROUTE_KEY);
  }

  function setRouteHandler(handler) {
    routeHandler = typeof handler === 'function' ? handler : null;
  }

  function isWebPushSupported() {
    return !!(
      config &&
      !config.IS_NATIVE &&
      window.isSecureContext &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    );
  }

  function isIOSDevice() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (
        navigator.platform === 'MacIntel' &&
        navigator.maxTouchPoints > 1
      );
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      navigator.standalone === true;
  }

  function decodeApplicationServerKey(value) {
    var padding = '='.repeat((4 - value.length % 4) % 4);

    var base64 = (value + padding)
      .replace(/-/g, '+')
      .replace(/_/g, '/');

    var raw = window.atob(base64);
    var output = new Uint8Array(raw.length);

    for (var i = 0; i < raw.length; i++) {
      output[i] = raw.charCodeAt(i);
    }

    return output;
  }

  async function getWebPushRegistration() {
    if (!isWebPushSupported()) {
      return null;
    }

    try {
      var registration = await navigator.serviceWorker.getRegistration();

      if (!registration) {
        registration = await navigator.serviceWorker.register(
          '/service-worker.js',
          { updateViaCache: 'none' }
        );
      }

      if (registration.active) {
        return registration;
      }

      return await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(function (resolve) {
          setTimeout(function () {
            resolve(null);
          }, 10000);
        })
      ]);
    } catch (error) {
      console.error('[BE-FIT Web Push] Service Worker:', error);
      return null;
    }
  }

  async function getWebPushConfig() {
    if (!Api || !Api.getToken()) {
      return { enabled: false };
    }

    var response = await Api.get('/profile/web-push/config');

    return response && response.data
      ? response.data
      : response;
  }

  async function getWebPushStatus() {
    var result = {
      supported: isWebPushSupported(),
      ios: isIOSDevice(),
      standalone: isStandalone(),
      permission: 'unsupported',
      subscribed: false,
      browserSubscribed: false,
      serverRegistered: false,
      enabled: false
    };

    if (!result.supported) {
      return result;
    }

    result.permission = Notification.permission;

    if (!Api || !Api.getToken()) {
      return result;
    }

    var sessionIdentity = Api.getSessionIdentity();
    var settings = await getWebPushConfig();

    result.enabled = !!(settings && settings.enabled);

    if (!result.enabled) {
      return result;
    }

    var registration = await getWebPushRegistration();

    if (!registration) {
      return result;
    }

    var subscription = await registration.pushManager.getSubscription();

    result.browserSubscribed = !!subscription;

    if (!subscription) {
      return result;
    }

    if (!Api.isSameSession(sessionIdentity)) {
      throw new Error('WEB_PUSH_SESSION_CHANGED');
    }

    var response = await Api.post(
      '/profile/web-push/status',
      {
        endpoint: subscription.endpoint
      }
    );

    if (!Api.isSameSession(sessionIdentity)) {
      throw new Error('WEB_PUSH_SESSION_CHANGED');
    }

    var data = response && response.data
      ? response.data
      : response;

    result.enabled = !!(data && data.enabled);
    result.serverRegistered = !!(data && data.registered);

    result.subscribed =
      result.enabled &&
      result.browserSubscribed &&
      result.serverRegistered &&
      result.permission === 'granted';

    return result;
  }

  async function prepareWebPush() {
    if (!isWebPushSupported()) {
      throw new Error('WEB_PUSH_UNSUPPORTED');
    }

    if (isIOSDevice() && !isStandalone()) {
      throw new Error('WEB_PUSH_INSTALL_REQUIRED');
    }

    if (!Api || !Api.getToken()) {
      throw new Error('WEB_PUSH_AUTH_REQUIRED');
    }

    var sessionIdentity = Api.getSessionIdentity();
    var settings = await getWebPushConfig();

    if (!settings || !settings.enabled || !settings.public_key) {
      throw new Error('WEB_PUSH_DISABLED');
    }

    var registration = await getWebPushRegistration();

    if (!registration) {
      throw new Error('WEB_PUSH_WORKER_NOT_READY');
    }

    if (!Api.isSameSession(sessionIdentity)) {
      throw new Error('WEB_PUSH_SESSION_CHANGED');
    }

    return {
      registration: registration,
      publicKey: decodeApplicationServerKey(settings.public_key),
      sessionIdentity: sessionIdentity
    };
  }

  var webPushOperationPending = false;

  async function enableWebPush(prepared) {
    if (webPushOperationPending) {
      throw new Error('WEB_PUSH_BUSY');
    }

    if (
      !prepared ||
      !Api ||
      !Api.getToken() ||
      !Api.isSameSession(prepared.sessionIdentity)
    ) {
      throw new Error('WEB_PUSH_AUTH_REQUIRED');
    }

    webPushOperationPending = true;

    var subscription = null;

    try {
      var permission = Notification.permission;

      if (permission === 'default') {
        permission = await Notification.requestPermission();
      }

      if (permission !== 'granted') {
        throw new Error('WEB_PUSH_PERMISSION_DENIED');
      }

      var manager = prepared.registration.pushManager;

      // Explicit activation creates a fresh browser subscription.
      // Avoid reusing a subscription from another account.
      var previous = await manager.getSubscription();
      if (!Api.isSameSession(prepared.sessionIdentity)) {
        throw new Error('WEB_PUSH_SESSION_CHANGED');
      }

      if (previous) {
        await Api.delete('/profile/web-push/subscriptions', {
          endpoint: previous.endpoint
        });
        if (!Api.isSameSession(prepared.sessionIdentity)) {
          throw new Error('WEB_PUSH_SESSION_CHANGED');
        }
        await previous.unsubscribe();
      }

      if (!Api.isSameSession(prepared.sessionIdentity)) {
        throw new Error('WEB_PUSH_SESSION_CHANGED');
      }

      subscription = await manager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: prepared.publicKey
      });

      if (!Api.isSameSession(prepared.sessionIdentity)) {
        throw new Error('WEB_PUSH_SESSION_CHANGED');
      }

      var payload = subscription.toJSON();

      payload.language = language();

      await Api.post(
        '/profile/web-push/subscriptions',
        payload,
        { timeout: 20000 }
      );

      if (!Api.isSameSession(prepared.sessionIdentity)) {
        throw new Error('WEB_PUSH_SESSION_CHANGED');
      }

      return true;
    } catch (error) {
      if (subscription) {
        try {
          await subscription.unsubscribe();
        } catch (cleanupError) {
          console.warn('[BE-FIT WEB PUSH] Cleanup failed.');
        }
      }

      throw error;
    } finally {
      webPushOperationPending = false;
    }
  }

  async function rebindExistingWebPush() {
    if (
      !Api ||
      !Api.hasPersistentSession() ||
      !Api.getToken() ||
      !isWebPushSupported() ||
      Notification.permission !== 'granted' ||
      webPushOperationPending
    ) {
      return false;
    }

    var sessionIdentity = Api.getSessionIdentity();

    webPushOperationPending = true;

    try {
      var registration = await getWebPushRegistration();

      if (!registration || !Api.isSameSession(sessionIdentity)) {
        return false;
      }

      var subscription =
        await registration.pushManager.getSubscription();

      if (!subscription || !Api.isSameSession(sessionIdentity)) {
        return false;
      }

      var response = await Api.post(
        '/profile/web-push/status',
        {
          endpoint: subscription.endpoint
        }
      );

      if (!Api.isSameSession(sessionIdentity)) {
        return false;
      }

      var status = response.data || {};

      if (!status.enabled || !status.registered) {
        return false;
      }

      var payload = subscription.toJSON();

      payload.language = language();
      payload.rebind_only = true;

      await Api.post(
        '/profile/web-push/subscriptions',
        payload,
        { timeout: 20000 }
      );

      return Api.isSameSession(sessionIdentity);

    } finally {
      webPushOperationPending = false;
    }
  }
  async function disableWebPush() {
    if (!isWebPushSupported()) {
      return false;
    }

    var registration = await getWebPushRegistration();

    if (!registration) {
      return false;
    }

    var subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
      return true;
    }

    var endpoint = subscription.endpoint;

    // Stop browser delivery first.
    await subscription.unsubscribe();

    var notifications = await registration.getNotifications();

    notifications.forEach(function (notification) {
      notification.close();
    });

    if (Api && Api.getToken()) {
      await Api.delete(
        '/profile/web-push/subscriptions',
        { endpoint: endpoint },
        { timeout: 10000 }
      );
    }

    return true;
  }

  window.BefitPush = {
    init: init,
    registerForCurrentUser: registerForCurrentUser,
    unregisterCurrentUser: unregisterCurrentUser,
    clearAfterAccountDeletion: clearAfterAccountDeletion,
    setRouteHandler: setRouteHandler,
    takePendingRoute: takePendingRoute,
    safeRoute: safeRoute,

    // Browser and PWA notifications.
    isWebPushSupported: isWebPushSupported,
    getWebPushStatus: getWebPushStatus,
    prepareWebPush: prepareWebPush,
    enableWebPush: enableWebPush,
    disableWebPush: disableWebPush,
    rebindExistingWebPush: rebindExistingWebPush,
  };
})(window, document);

(function (window, $) {
  'use strict';

  var config = window.BEFIT_CONFIG;
  var I18n = window.BefitI18n;

  function normalizePath(path) {
    if (!path) return '';
    return path.charAt(0) === '/' ? path : '/' + path;
  }

  function parseError(xhr) {
    var payload = xhr && xhr.responseJSON ? xhr.responseJSON : null;
    var message = payload && payload.message ? payload.message : 'Something went wrong. Please try again.';
    if (I18n) message = I18n.t(message);
    var details = [];

    if (payload && payload.errors && typeof payload.errors === 'object') {
      Object.keys(payload.errors).forEach(function (field) {
        var fieldErrors = payload.errors[field];
        if (!Array.isArray(fieldErrors)) fieldErrors = [fieldErrors];
        fieldErrors.forEach(function (item) {
          if (item) details.push(I18n ? I18n.t(String(item)) : String(item));
        });
      });
    }

    return {
      status: xhr ? xhr.status : 0,
      message: message,
      details: details,
      payload: payload,
      requestId: xhr && xhr.getResponseHeader ? (xhr.getResponseHeader('X-Request-ID') || '') : ''
    };
  }

  var refreshPromise = null;
  var authLockName = 'befit-auth-session';
  function storedUserId() {
    try {
      var user = JSON.parse(
        localStorage.getItem(config.USER_KEY) || 'null'
      );

      return user && user.id
        ? String(user.id)
        : '';

    } catch (error) {
      return '';
    }
  }
  var Api = {

    getSessionIdentity: function () {
      var sessionId = localStorage.getItem(
        config.AUTH_SESSION_KEY
      );

      if (Api.hasPersistentSession()) {
        return sessionId ? 'persistent:' + sessionId : '';
      }

      var token = Api.getToken();

      return token ? 'legacy:' + token : '';
    },

    isSameSession: function (identity) {
      return !!identity &&
        Api.getSessionIdentity() === identity;
    },
    getToken: function () {
      return localStorage.getItem(config.TOKEN_KEY) || '';
    },

    setToken: function (token) {
      if (token) localStorage.setItem(config.TOKEN_KEY, token);
      else localStorage.removeItem(config.TOKEN_KEY);
    },

    clearSession: function () {
      localStorage.removeItem(config.TOKEN_KEY);
      localStorage.removeItem(config.USER_KEY);
      localStorage.removeItem(config.PERSISTENT_LOGIN_KEY);
      localStorage.removeItem(config.AUTH_SESSION_KEY);
    },

    supportsPersistentLogin: function () {
      return !config.IS_NATIVE &&
        window.isSecureContext &&
        !!navigator.locks;
    },

    hasPersistentSession: function () {
      return Api.supportsPersistentLogin() &&
        localStorage.getItem(config.PERSISTENT_LOGIN_KEY) === '1';
    },

    setPersistentSession: function (enabled) {
      if (enabled && Api.supportsPersistentLogin()) {
        localStorage.setItem(config.PERSISTENT_LOGIN_KEY, '1');
      } else {
        localStorage.removeItem(config.PERSISTENT_LOGIN_KEY);
      }
    },

    getRememberMe: function () {
      return localStorage.getItem(config.REMEMBER_ME_KEY) !== '0';
    },

    setRememberMe: function (enabled) {
      localStorage.setItem(
        config.REMEMBER_ME_KEY,
        enabled ? '1' : '0'
      );
    },

    acceptLogin: function (data) {
      var persistent = data.persistent_login === true;

      if (persistent && !data.auth_session_id) {
        throw {
          status: 500,
          message: 'Invalid authentication response.',
          details: []
        };
      }

      if (persistent) {
        localStorage.setItem(
          config.AUTH_SESSION_KEY,
          String(data.auth_session_id)
        );
      } else {
        localStorage.removeItem(config.AUTH_SESSION_KEY);
      }

      Api.setToken(data.token);
      Api.setPersistentSession(persistent);
    },

    withAuthLock: function (callback) {
      if (Api.supportsPersistentLogin()) {
        return navigator.locks.request(
          authLockName,
          callback
        );
      }

      return Promise.resolve().then(callback);
    },

    refreshSession: function (previousToken, expectedSession) {
      expectedSession = expectedSession || Api.getSessionIdentity();

      if (!Api.isSameSession(expectedSession)) {
        return Promise.reject({
          status: 409,
          message: 'The active session has changed.',
          details: []
        });
      }

      if (!Api.hasPersistentSession()) {
        return Promise.reject({
          status: 401,
          message: 'Your session has expired.',
          details: []
        });
      }

      if (refreshPromise) {
        return refreshPromise;
      }

      refreshPromise = Api.withAuthLock(async function () {

        if (!Api.isSameSession(expectedSession)) {
          throw {
            status: 409,
            message: 'The active session has changed.',
            details: []
          };
        }

        if (!Api.hasPersistentSession()) {
          throw {
            status: 401,
            message: 'Your session has expired.',
            details: []
          };
        }

        var currentToken = Api.getToken();

        // Another tab may already have refreshed the session.
        if (currentToken && currentToken !== previousToken) {
          return currentToken;
        }

        var response = await Api.post(
          '/auth/refresh',
          {},
          {
            auth: false,
            credentials: true
          }
        );

        if (
          !response ||
          !response.data ||
          !response.data.token ||
          response.data.persistent_login !== true
        ) {
          throw {
            status: 500,
            message: 'Invalid session refresh response.',
            details: []
          };
        }

        if (!Api.hasPersistentSession()) {
          throw {
            status: 401,
            message: 'Your session has expired.',
            details: []
          };
        }

        if (
          !Api.isSameSession(expectedSession) ||
          'persistent:' + String(response.data.auth_session_id) !== expectedSession
        ) {
          throw {
            status: 409,
            message: 'The active session has changed.',
            details: []
          };
        }

        Api.acceptLogin(response.data);

        return response.data.token;

      }).finally(function () {
        refreshPromise = null;
      });

      return refreshPromise;
    },

    logout: function () {
      return Api.withAuthLock(async function () {
        var token = Api.getToken();

        if (Api.hasPersistentSession()) {
          await Api.post(
            '/auth/session/logout',
            {},
            {
              auth: false,
              credentials: true,
              skipRefresh: true
            }
          );
        } else if (token) {
        try {
          await Api.post(
            '/auth/logout',
            {},
            {
              skipRefresh: true,
              suppressUnauthorized: true
            }
          );
        } catch (error) {
          if (!error || error.status !== 401) {
            throw error;
          }
        }
      }

        Api.clearSession();
      });
    },

    request: function (method, path, data, options) {
      options = options || {};

      var token = Api.getToken();
      var requestUserId = storedUserId();
      var requestSession = Api.getSessionIdentity();

      var ajaxOptions = {
        url: config.API_BASE_URL.replace(/\/$/, '') + normalizePath(path),
        method: method,
        dataType: 'json',
        timeout: options.timeout || 20000,
        headers: $.extend(
          {
            'Accept-Language': config.LANGUAGE === 'el' ? 'el' : 'en'
          },
          options.headers || {}
        )
      };

      if (options.credentials === true && !config.IS_NATIVE) {
        ajaxOptions.xhrFields = {
          withCredentials: true
        };
      }

      if (token && options.auth !== false) {
        ajaxOptions.headers.Authorization = 'Bearer ' + token;
      }

      if (method === 'GET') {
        ajaxOptions.cache = false;
        ajaxOptions.data = data || {};
      } else if (data !== undefined) {
        ajaxOptions.contentType = 'application/json; charset=utf-8';
        ajaxOptions.data = JSON.stringify(data);
      }

      return new Promise(function (resolve, reject) {
        $.ajax(ajaxOptions)
          .done(function (response) {
            if (
              options.auth !== false &&
              requestSession &&
              !Api.isSameSession(requestSession)
            ) {
              reject({
                status: 409,
                message: 'The active session has changed.',
                details: []
              });

              return;
            }

            resolve(response);
          })
          .fail(async function (xhr) {
            var error = parseError(xhr);

            if (window.console && console.warn) {
              console.warn('[BE-FIT API]', {
                status: error.status,
                requestId: error.requestId,
                path: path,
                message: error.message
              });
            }

            var canRefresh =
              error.status === 401 &&
              error.payload &&
              error.payload.code === 'ACCESS_TOKEN_EXPIRED' &&
              options.auth !== false &&
              options.skipRefresh !== true &&
              options.retried !== true &&
              Api.hasPersistentSession();

            if (canRefresh) {
              try {
                if (!Api.isSameSession(requestSession)) {
                  throw {
                    status: 409,
                    message: 'The active session has changed.',
                    details: []
                  };
                }

                await Api.refreshSession(token, requestSession);

                if (!Api.isSameSession(requestSession)) {
                  throw {
                    status: 409,
                    message: 'The active session has changed.',
                    details: []
                  };
                }
                if (
                  requestUserId &&
                  storedUserId() !== requestUserId
                ) {
                  throw {
                    status: 409,
                    message: 'The active account has changed.',
                    details: []
                  };
                }

                var retryOptions = $.extend({}, options, {
                  retried: true
                });

                var response = await Api.request(
                  method,
                  path,
                  data,
                  retryOptions
                );

                resolve(response);

              } catch (refreshError) {
                if (
                  refreshError.status === 401 &&
                  Api.hasPersistentSession() &&
                  Api.getToken() === token
                ) {
                  $(document).trigger(
                    'befit:unauthorized',
                    [refreshError]
                  );
                }

                reject(refreshError);
              }

              return;
            }

            if (
              error.status === 401 &&
              options.auth !== false &&
              options.suppressUnauthorized !== true &&
              Api.getToken() === token
            ) {
              $(document).trigger(
                'befit:unauthorized',
                [error]
              );
            }

            reject(error);
          });
      });
    },

    get: function (path, query, options) {
      return Api.request('GET', path, query, options);
    },
    post: function (path, body, options) {
      return Api.request('POST', path, body, options);
    },
    put: function (path, body, options) {
      return Api.request('PUT', path, body, options);
    },
    patch: function (path, body, options) {
      return Api.request('PATCH', path, body, options);
    },
    delete: function (path, body, options) {
      return Api.request('DELETE', path, body, options);
    },
    errorMessage: function (error) {
      if (!error) return I18n ? I18n.t('Something went wrong.') : 'Something went wrong.';
      if (error.status === 0) return I18n ? I18n.t('Unable to reach the server. Check your connection and try again.') : 'Unable to reach the server. Check your connection and try again.';
      var parts = [error.message || (I18n ? I18n.t('Something went wrong.') : 'Something went wrong.')];
      if (error.details && error.details.length) {
        parts.push(error.details.join(' '));
      }
      return parts.join(' ');
    }
  };

  window.BefitApi = Api;
})(window, jQuery);

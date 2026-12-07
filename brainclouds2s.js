'use strict';
var https = require('https')

// One keep-alive agent for every S2S request.
const s2sKeepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 8 })

var util = require('util')

var RTT = require('./brainclouds2s-rtt')

// Constants
const SERVER_SESSION_EXPIRED = 40365    // Error code for expired session
const CLIENT_NETWORK_ERROR = 90001
const MAX_SESSION_RETRIES = 3
const HEARTBEAT_INTERVALE_MS = 60 * 30 * 1000   // 30 minutes heartbeat interval

const SENSITIVE_KEYS = ['secretKey', 'serverSecret', 'ApiKey', 'secret', 'token', 'X-RTT-SECRET', 'sessionId']

function redactSecretKeys(s) {
    for (const key of SENSITIVE_KEYS) {
        const search = `"${key}":`
        let idx = s.indexOf(search)
        while (idx >= 0) {
            // Skip past the colon and any whitespace to find the opening quote
            // (handles both compact "key":"val" and pretty-printed "key": "val")
            let pos = idx + search.length
            while (pos < s.length && s[pos] !== '"') pos++
            if (pos >= s.length) break
            const valueStart = pos + 1 // skip opening quote
            const valueEnd = s.indexOf('"', valueStart)
            if (valueEnd < 0) break
            s = s.slice(0, valueStart) + '[REDACTED]' + s.slice(valueEnd)
            idx = s.indexOf(search, valueStart + 10)
        }
    }
    return s
}

const STATE_DISCONNECTED = 0
const STATE_AUTHENTICATING = 1
const STATE_CONNECTED = 2

// Log callback if set, else console. A failing logger never interrupts the request.
function log(context, level, message, details) {
    if (context.logCallback) {
        const onError = error => console.error(`[S2S Log Callback Error ${context.appId}]`, error)
        try {
            const result = context.logCallback(context, { ...details, level, message })
            if (result && typeof result.catch === 'function') {
                result.catch(onError)
            }
            return
        }
        catch (error) {
            onError(error)
        }
    }
    console.log(message)
}

// Execute the S2S request
function s2sRequest(context, json, callback) {
    var postData = JSON.stringify(json)

    if (context.logEnabled) {
        const logData = context.showSecretLogs ? postData : redactSecretKeys(postData)
        log(context, 'debug', `[S2S SEND ${context.appId}] ${logData}`)
    }

    var options = {
        host: context.url,
        path: '/s2sdispatcher',
        method: 'POST',
        agent: s2sKeepAliveAgent,
        headers: {
            'Content-Type': 'application/json',
            'Content-Length': (new util.TextEncoder().encode(postData)).length
        }
    }

    var req = https.request(options, res => {
        var data = ''

        // A chunk of data has been recieved.
        res.on('data', chunk => {
            data += chunk
        })

        // The whole response has been received. Print out the result.
        res.on('end', () => {
            if (context.logEnabled) {
                const logData = context.showSecretLogs ? data : redactSecretKeys(data)
                log(context, 'debug', `[S2S RECV ${context.appId}] ${logData}`, { statusCode: res.statusCode })
            }
            let responseData = null;
            if (data) {
                try {
                    responseData = JSON.parse(data);
                }
                catch (error) {
                    log(context, 'error', `[S2S Error parsing response data ${context.appId}] ${error}`, {
                        error,
                        statusCode: res.statusCode,
                        responseBody: context.showSecretLogs ? data : redactSecretKeys(data)
                    })
                }
            }
            callCallback(context, responseData, callback)
        })
    }).on("error", err => {
        // A log callback always gets errors; the console only when logging is enabled.
        if (context.logEnabled || context.logCallback) {
            log(context, 'error', `[S2S Error making request ${context.appId}] ${err.message}`, { error: err })
        }
        callCallback(context, null, callback)
    })

    // write data to request body
    req.write(postData)
    req.end()
}

function startHeartbeat(context) {
    stopHeartbeat(context)
    context.heartbeatInternalId = setInterval(() => {
        if (context.logEnabled) {
            log(context, 'debug', 'Heartbeat')
        }
        // Queued like any request, so it never pops someone else's entry.
        queueRequest(context, {
            service: "heartbeat",
            operation: "HEARTBEAT"
        }, (context, data) => {
            if (!(data && data.status === 200)) {
                exports.disconnect(context)
            }
        })
    }, HEARTBEAT_INTERVALE_MS)
}

function stopHeartbeat(context) {
    if (context.heartbeatInternalId) {
        clearInterval(context.heartbeatInternalId)
        context.heartbeatInternalId = null
    }
}

// Tests set context.transport to feed canned responses.
function send(context, json, callback) {
    (context.transport || s2sRequest)(context, json, callback)
}

function networkError() {
    return { status: 900, reason_code: CLIENT_NETWORK_ERROR, status_message: "No response from server" }
}

// The message if there is one, else the packet body.
function responseOf(data) {
    if (data && data.messageResponses && data.messageResponses.length > 0) {
        return data.messageResponses[0]
    }
    return data || networkError()
}

// 40365 can come at packet level (HTTP 403) or message level (HTTP 200).
function isSessionExpired(data) {
    const message = data ? responseOf(data) : null
    return !!message && message.status != 200 && message.reason_code === SERVER_SESSION_EXPIRED
}

function authenticateInternal(context, callback) {
    let packetId = 0
    context.state = STATE_AUTHENTICATING;

    let json = {
        packetId: packetId,
        messages: [
            {
                service: "authenticationV2",
                operation: "AUTHENTICATE",
                data: {
                    appId: context.appId,
                    serverName: context.serverName,
                    serverSecret: context.serverSecret
                }
            }
        ]
    }

    send(context, json, (context, data) => {
        let message = responseOf(data)

        if (message.status === 200 && message.data && message.data.sessionId) {
            context.state = STATE_CONNECTED
            context.packetId = data.packetId + 1
            context.sessionId = message.data.sessionId

            // Start heartbeat
            startHeartbeat(context)
        }
        else {
            expireSession(context)
            context.retryCount = 0
            failAllRequests(context, message)
        }

        callCallback(context, message, callback)
    })
}

function expireSession(context) {
    stopHeartbeat(context)
    context.state = STATE_DISCONNECTED
    context.packetId = 0
    context.sessionId = null
}

// Re-auth, then resend the head of the queue (still there; never re-queued).
function reAuth(context) {
    authenticateInternal(context, (context) => {
        if (context.state == STATE_CONNECTED && context.requestQueue.length > 0) {
            let nextRequest = context.requestQueue[0];
            request(context, nextRequest.json, nextRequest.callback)
        }
    })
}

function queueRequest(context, json, callback) {
    context.requestQueue.push({ json: json, callback: callback });

    // If only 1 in the queue, then send the request immediately
    // Also make sure we're not in the process of authenticating
    if (context.requestQueue.length == 1 &&
        context.state != STATE_AUTHENTICATING) {
        request(context, json, callback)
    }
}

function failAllRequests(context, message) {
    // Callback to all queued messages
    let requestQueue = context.requestQueue;
    context.requestQueue = [];
    for (let queued of requestQueue) {
        callCallback(context, message, queued.callback);
    }
}

function request(context, json, callback) {
    let packet = {
        packetId: context.packetId,
        sessionId: context.sessionId,
        messages: [json]
    }

    context.packetId++

    send(context, packet, (context, data) => {
        // Only a request sent with a session can recover; before authenticate() it just fails.
        if (packet.sessionId && isSessionExpired(data) && context.retryCount < MAX_SESSION_RETRIES) {
            context.retryCount++
            expireSession(context)
            reAuth(context);
            return
        }

        // Callback first, so a request made from it queues behind this one
        callCallback(context, responseOf(data), callback)

        // This request is complete and safe to remove from queue after invoking callback
        context.requestQueue.splice(0, 1);
        context.retryCount = 0;

        // Do next request in queue
        if (context.requestQueue.length > 0 && context.state != STATE_AUTHENTICATING) {
            let nextRequest = context.requestQueue[0];
            request(context, nextRequest.json, nextRequest.callback)
        }
    })
}

/**
 * Invoke a given callback.
 * @param context S2S context object
 * @param data Content object to be sent
 * @param callback Function to be executed
 */
function callCallback(context, data, callback) {
    if (callback != null) {
        try {
            callback(context, data);
        }
        catch (error) {
            log(context, 'error', `[S2S Callback Error ${context.appId}] ${error}`, { error })
        }
    }
}

/*
 * Create a new S2S context
 * @param appId Application ID
 * @param serverName Server name
 * @param serverSecret Server secret key
 * @param url The server url to send the request to. Defaults to the default 
 *            brainCloud portal
 * @param autoAuth If sets to true, the context will authenticate on the
 *                 first request if it's not already. Otherwise,
 *                 authenticate() or authenticateSync() must be called
 *                 successfully first before doing requests. WARNING: This
 *                 used to be implied true.
 * 
 *                 It is recommended to put this to false, manually
 *                 call authenticate, and wait for a successful response
 *                 before proceeding with other requests.
 * @return A new S2S context
 */
exports.init = (appId, serverName, serverSecret, url, autoAuth) => {
    if (!url) {
        url = "api.braincloudservers.com"
    }

    return {
        url: url,
        appId: appId,
        serverName: serverName,
        serverSecret: serverSecret,
        logEnabled: false,
        logCallback: null,
        showSecretLogs: false,
        state: STATE_DISCONNECTED,
        packetId: 0,
        sessionId: null,
        heartbeatInternalId: null,
        autoAuth: autoAuth ? true : false,
        retryCount: 0,
        requestQueue: []
    }
}

/*
 * Force disconnect a S2S session
 * @param context S2S context object returned by init
 */
exports.disconnect = context => {
    stopHeartbeat(context)
    context.state = STATE_DISCONNECTED
    context.retryCount = 0
    context.packetId = 0
    context.sessionId = null
    context.requestQueue = []
}

/*
 * Set whether S2S messages and errors use the configured logging destination
 * @param context S2S context object returned by init
 * @param enabled Will log if true. Default false
 */
exports.setLogEnabled = (context, enabled) => {
    context.logEnabled = enabled
}

/*
 * Set a callback for core S2S logs, in place of the console.
 * Errors (transport, parsing, request callback) always reach it; request,
 * response and heartbeat entries still need setLogEnabled(context, true).
 * @param context S2S context object returned by init
 * @param callback Function (context, entry), or null to restore console logging.
 *                 entry contains level ('debug' or 'error'), message, and
 *                 optional error, statusCode and responseBody fields.
 */
exports.setLogCallback = (context, callback) => {
    if (callback !== null && typeof callback !== 'function') {
        throw new TypeError('Log callback must be a function or null')
    }
    context.logCallback = callback
}

/*
 * Control whether sensitive fields (serverSecret, token, etc.) are shown in logs.
 * When false (default), those values are replaced with [REDACTED].
 * @param context S2S context object returned by init
 * @param enabled Show secrets if true. Default false
 */
exports.setShowSecretLogs = (context, enabled) => {
    context.showSecretLogs = enabled
}

/*
 * Authenticate
 * @param context S2S context object returned by init
 * @param callback Callback function with signature: (context, result)
 */
exports.authenticate = (context, callback) => {
    authenticateInternal(context, callback)
}

/*
 * Send an S2S request
 * @param context S2S context object returned by init
 * @param json Content object to be sent
 * @param callback Callback function with signature: (context, result)
 */
exports.request = (context, json, callback) => {
    if (context.state == STATE_DISCONNECTED && context.autoAuth) {
        authenticateInternal(context, (context, result) => {
            if (context.state == STATE_CONNECTED &&
                result && result.status == 200) {
                if (context.requestQueue.length > 0) {
                    let nextRequest = context.requestQueue[0];
                    request(context, nextRequest.json, nextRequest.callback)
                }
            }
        });
    }
    queueRequest(context, json, callback);
}

/**
 * Attempts to establish an RTT connection to the brainCloud servers.
 * @param {*} context object containing session data (appId, serverName, etc.)
 * @param {*} success function to be invoked when an RTT connection has been established
 * @param {*} failure function to be invoked if an RTT connection is not established
 * @returns if RTT is already enabled
 */
exports.enableRTT = (context, success, failure) => {
    RTT.enableRTT(context, success, failure)
}

/**
 * Disables the RTT connection.
 * @returns if RTT is not enabled
 */
exports.disableRTT = () => {
    RTT.disableRTT()
}

/**
 * Returns whether or not RTT is enabled.
 * @returns True if RTT is enabled
 */
exports.rttIsEnabled = () => {
    return RTT.rttIsEnabled()
}

/**
 * Registers a callback for all RTT services
 * @param {*} callback function to be invoked when receiving RTT updates
 */
exports.registerRTTRawCallback = (callback) => {
    RTT.registerRTTRawCallback(callback)
}

/**
 * Deregisters the RTT callback.
 */
exports.deregisterRTTRawCallback = () => {
    RTT.deregisterRTTRawCallback()
}

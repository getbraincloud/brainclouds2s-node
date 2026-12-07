
const fs = require('fs')
let S2S = require('./brainclouds2s.js');
let GFV3 = require('./brainclouds2s-globalfilev3.js');
let PRL = require('./brainclouds2s-prl.js');

/**
 * Tests are running within NodeJS not a browser.
 *
 * As a result, we need to set up the global 'window' object and
 * initialize the XMLHttpRequest, WebSocket and LocalStorage facilities.
 */

// Set up XMLHttpRequest.
XMLHttpRequest = require("xmlhttprequest").XMLHttpRequest;
window = {
    XMLHttpRequest: XMLHttpRequest
};
XMLHttpRequest.UNSENT = 0;
XMLHttpRequest.OPENED = 1;
XMLHttpRequest.HEADERS_RECEIVED = 2;
XMLHttpRequest.LOADING = 3;
XMLHttpRequest.DONE = 4;

// Set up WebSocket.
WebSocket = require('ws');

var fail_log = [];
var filters = process.argv[2];
console.log("filters: " + filters);

var GAME_ID = "";
var SECRET = "";
var GAME_VERSION = "";
var SERVER_URL = "";
var PARENT_LEVEL_NAME = "";
var CHILD_APP_ID = "";
var PEER_NAME = "";
var SERVER_NAME = "";
var SERVER_SECRET = "";
var S2S_URL = "";
loadIDs();

function loadIDs()
{
    let buffer = fs.readFileSync('ids.txt');
    let lines = buffer.toString().split("\n");
    let ids = lines.reduce((ids, line) =>
    {

        let keyVal = line.split("=");

        if(keyVal[0] !== undefined && keyVal[1] !== undefined) {
            let key = keyVal[0].trim();
            let value = keyVal[1].trim();

            if (key === "serverUrl")
            {
                // In javascript we remove the "dispatcherv2" after the url
                value = value.replace("/dispatcherv2", "");
            }

            ids[key] = value;
        }

        return ids;
    }, {});

    GAME_ID = ids.appId;
    SECRET = ids.secret;
    GAME_VERSION = ids.version;
    SERVER_URL = ids.serverUrl;
    PARENT_LEVEL_NAME = ids.parentLevelName;
    CHILD_APP_ID = ids.childAppId;
    CHILD_SECRET = ids.childSecret;
    PEER_NAME = ids.peerName;
    SERVER_NAME = ids.serverName;
    SERVER_SECRET = ids.serverSecret;
    S2S_URL = ids.s2sUrl.split('/')[2];

    console.log("ids.txt:");
    console.log("  GAME_ID: " + GAME_ID);
    console.log("  SECRET: [REDACTED]");
    console.log("  GAME_VERSION: " + GAME_VERSION);
    console.log("  SERVER_URL: " + SERVER_URL);
    console.log("  PARENT_LEVEL_NAME: " + PARENT_LEVEL_NAME);
    console.log("  CHILD_APP_ID: " + CHILD_APP_ID);
    console.log("  CHILD_SECRET: [REDACTED]");
    console.log("  PEER_NAME: " + PEER_NAME);
    console.log("  SERVER_NAME: " + SERVER_NAME);
    console.log("  SERVER_SECRET: [REDACTED]");
    console.log("  S2S_URL: " + S2S_URL);
}

var module_beforeFn;
var module_afterFn;
var isModuleRunnable;
var module_name;
var test_name;
var test_count = 0;
var test_passed = 0;
var resolve_test;
var sub_testCount = 0;
var sub_testPass = 0;

function module(name, beforeFn, afterFn)
{
    module_name = name;
    module_beforeFn = beforeFn;
    module_afterFn = afterFn;
    isModuleRunnable = filters ? name.match(new RegExp(filters, "i")) : true;
    return isModuleRunnable;
}

async function asyncTest(name, expected, testFn)
{
    if (arguments.length === 2)
    {
        testFn = expected;
        expected = 1;
    }
    
    test_name = module_name + " : " + name;

    if (!isModuleRunnable && !name.match(new RegExp(filters, "i")))
    {
        return;
    }

    ++test_count;

    console.log("TEST: \x1b[36m" + test_name + "\x1b[0m");
    
    if (module_beforeFn)
    {
        try
        {
            await module_beforeFn();
        }
        catch (e)
        {
            console.log(e);
            process.exit(1);
        }
    }
    if (testFn)
    {
        sub_testPass = 0;
        
        try
        {
            await function()
            {
                return new Promise(resolve =>
                {
                    resolve_test = resolve;
                    testFn();
                });
            }();
        }
        catch (e)
        {
            console.log(e);
            resolve_test();
        }
                    
        if (sub_testPass === expected)
        {
            ++test_passed;
            console.log("\x1b[36m" + test_name + " \x1b[32m[PASSED]\x1b[0m (" + sub_testPass + " == " + expected + ")");
        }
        else
        {
            var log = "\x1b[36m" + test_name + " \x1b[31m[FAILED]\x1b[0m (" + sub_testPass + " != " + expected + ")";
            fail_log.push(log);
            console.log(log);
        }
    }
    if (module_afterFn)
    {
        try
        {
            await module_afterFn();
        }
        catch (e)
        {
            console.log(e);
            process.exit(1);
        }
    }
}

function passed(expr, log)
{
    ++sub_testPass;
    console.log("\x1b[36m" + test_name + " \x1b[32m[OK]\x1b[36m (" + expr + ")\x1b[0m" + log);
}

function failed(expr, logex)
{
    var log = "\x1b[36m" + test_name + " \x1b[31m[FAILED]\x1b[36m (" + expr + ")\x1b[0m" + logex;
    fail_log.push(log);
    console.log(log);
}

function ok(result, log)
{
    if (result) passed(result, log);
    else failed(result, log);
}

function equal(actual, expected, log)
{
    if (actual === expected) passed(actual + " == " + expected, log);
    else failed(actual + " != " + expected, log);
}

function notEqual(actual, expected, log)
{
    if (actual !== expected) passed(actual + " != " + expected, log);
    else failed(actual + " == " + expected, log);
}

function greaterEq(actual, expected, log)
{
    if (actual >= expected) passed(actual + " >= " + expected, log);
    else failed(actual + " < " + expected, log);
}

const STATE_DISCONNECTED = 0
const STATE_CONNECTED = 2

function newContext(autoAuth, serverSecret)
{
    let s2s = S2S.init(GAME_ID, SERVER_NAME, serverSecret || SERVER_SECRET, S2S_URL, autoAuth)
    S2S.setLogEnabled(s2s, true)
    return s2s
}

function runScript(scriptName)
{
    return { service: "script", operation: "RUN", data: { scriptName: scriptName || "testScript2" } }
}

const BAD_OPERATION = { service: "script", operation: "NOT_AN_OPERATION", data: {} }

// Canned-response context: handler(message) returns the packet the server would send.
function cannedContext(handler)
{
    let s2s = S2S.init("00000", "canned", "canned", "localhost", false)
    s2s.sent = []
    s2s.transport = (context, packet, callback) =>
    {
        let message = packet.messages[0]
        s2s.sent.push(message.operation === "AUTHENTICATE" ? "AUTH" : message.data.scriptName)
        let response = handler(message)
        setImmediate(() => callback(context, response))
    }
    return s2s
}

const CANNED_AUTH_OK = { packetId: 0, status: 200, messageResponses: [{ status: 200, data: { sessionId: "canned-session" } }] }
const CANNED_AUTH_FAIL = { packetId: 0, status: 200, messageResponses: [{ status: 403, reason_code: 40001, status_message: "canned auth failure" }] }
const CANNED_OK = { packetId: 1, status: 200, messageResponses: [{ status: 200, data: {} }] }
const CANNED_EXPIRED_MESSAGE = { packetId: 1, status: 200, messageResponses: [{ status: 403, reason_code: 40365 }] }
const CANNED_EXPIRED_PACKET = { status: 403, reason_code: 40365 }

function count(list, item)
{
    return list.filter(x => x === item).length
}

async function run_tests()
{
    module("S2S", null, null);

    // ---- CreateContext ----

    await asyncTest("CreateContext.Create", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false)
        equal(s2s.state, STATE_DISCONNECTED, "Not authenticated")
        equal(s2s.sessionId, null, "No session")
        resolve_test();
    })

    // ---- ValidContext ----

    await asyncTest("ValidContext.Authenticate", 3, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            equal(s2s.state, STATE_CONNECTED, "Connected");
            ok(!!s2s.sessionId, "Has session");
            resolve_test();
        })
    })

    await asyncTest("ValidContext.RunScript", 2, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, JSON.stringify(result));
                resolve_test();
            })
        })
    })

    await asyncTest("ValidContext.SuccessiveCalls", 4, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            let doneCount = 0;
            for (let i = 0; i < 3; ++i)
                S2S.request(s2s, runScript(), (s2s, result) =>
                {
                    equal(result && result.status, 200, JSON.stringify(result));
                    if (++doneCount == 3) resolve_test();
                })
        })
    })

    await asyncTest("ValidContext.BadRequestJson", 3, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, {}, (s2s, result) =>
            {
                notEqual(result && result.status, 200, JSON.stringify(result));
                S2S.request(s2s, runScript(), (s2s, result) =>
                {
                    equal(result && result.status, 200, "Context still works: " + JSON.stringify(result));
                    resolve_test();
                })
            })
        })
    })

    await asyncTest("ValidContext.BadRequest", 3, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, BAD_OPERATION, (s2s, result) =>
            {
                notEqual(result && result.status, 200, JSON.stringify(result));
                S2S.request(s2s, runScript(), (s2s, result) =>
                {
                    equal(result && result.status, 200, "Context still works: " + JSON.stringify(result));
                    resolve_test();
                })
            })
        })
    })

    await asyncTest("ValidContext.RunScriptUnicode", 3, () =>
    {
        const text = "Player wysłał(a) ci zaproszenie do znajomych"
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            let lines = []
            let realLog = console.log
            console.log = (...args) => { lines.push(args.join(" ")); realLog(...args) }
            S2S.request(s2s, {
                service: "script",
                operation: "RUN",
                data: {
                    scriptName: "testScript2",
                    scriptData: {
                        profileIds: ["Some profile ID"],
                        alertContent: { body: text },
                        customData: {}
                    }
                }
            }, (s2s, result) =>
            {
                console.log = realLog
                equal(result && result.status, 200, JSON.stringify(result));
                // testScript2 doesn't echo, so check the text went out intact.
                ok(lines.some(l => l.indexOf("[S2S SEND") === 0 && l.indexOf(text) >= 0), "Unicode sent unchanged");
                resolve_test();
            })
        })
    })

    await asyncTest("ValidContext.RequestBeforeAuthFails", 5, () =>
    {
        let s2s = newContext(false)
        let doneCount = 0;
        for (let i = 0; i < 3; ++i)
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 403, JSON.stringify(result));
                if (++doneCount < 3) return
                setImmediate(() =>
                {
                    equal(s2s.state, STATE_DISCONNECTED, "Still not authenticated");
                    equal(s2s.sessionId, null, "No session");
                    resolve_test();
                })
            })
    })

    // ---- AutoAuth ----

    await asyncTest("AutoAuth.FirstRequestAuthenticates", 3, () =>
    {
        let s2s = newContext(true)
        S2S.request(s2s, runScript(), (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            equal(s2s.state, STATE_CONNECTED, "Connected");
            ok(!!s2s.sessionId, "Has session");
            resolve_test();
        })
    })

    await asyncTest("AutoAuth.RunScript", 1, () =>
    {
        let s2s = newContext(true)
        S2S.request(s2s, runScript(), (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            resolve_test();
        })
    })

    await asyncTest("AutoAuth.SuccessiveCalls", 3, () =>
    {
        let s2s = newContext(true)
        let doneCount = 0;
        for (let i = 0; i < 3; ++i)
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, JSON.stringify(result));
                if (++doneCount == 3) resolve_test();
            })
    })

    await asyncTest("AutoAuth.BadRequest", 2, () =>
    {
        let s2s = newContext(true)
        S2S.request(s2s, BAD_OPERATION, (s2s, result) =>
        {
            notEqual(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, "Context still works: " + JSON.stringify(result));
                resolve_test();
            })
        })
    })

    await asyncTest("AutoAuth.BadSecretFails", 4, () =>
    {
        let s2s = newContext(true, "not-the-secret")
        let doneCount = 0;
        for (let i = 0; i < 3; ++i)
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                notEqual(result && result.status, 200, JSON.stringify(result));
                if (++doneCount < 3) return
                equal(s2s.state, STATE_DISCONNECTED, "Not authenticated");
                resolve_test();
            })
    })

    // ---- BadServerSecret ----

    await asyncTest("BadServerSecret.AuthFails", 2, () =>
    {
        let s2s = newContext(false, "not-the-secret")
        S2S.authenticate(s2s, (s2s, result) =>
        {
            notEqual(result && result.status, 200, JSON.stringify(result));
            equal(s2s.state, STATE_DISCONNECTED, "Disconnected");
            resolve_test();
        })
    })

    await asyncTest("BadServerSecret.SuccessiveCallsFail", 4, () =>
    {
        let s2s = newContext(false, "not-the-secret")
        S2S.authenticate(s2s, (s2s, result) =>
        {
            notEqual(result && result.status, 200, JSON.stringify(result));
            let doneCount = 0;
            for (let i = 0; i < 3; ++i)
                S2S.request(s2s, runScript(), (s2s, result) =>
                {
                    notEqual(result && result.status, 200, JSON.stringify(result));
                    if (++doneCount == 3) resolve_test();
                })
        })
    })

    // ---- BadRequests ----

    await asyncTest("BadRequests.SingleBadRequest", 2, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, BAD_OPERATION, (s2s, result) =>
            {
                notEqual(result && result.status, 200, JSON.stringify(result));
                resolve_test();
            })
        })
    })

    await asyncTest("BadRequests.QueueWithOneBad", 4, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, "First: " + JSON.stringify(result));
            })
            S2S.request(s2s, BAD_OPERATION, (s2s, result) =>
            {
                notEqual(result && result.status, 200, "Bad: " + JSON.stringify(result));
            })
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, "Last: " + JSON.stringify(result));
                resolve_test();
            })
        })
    })

    // ---- SessionExpiry ----

    await asyncTest("SessionExpiry.PacketLevelRecovers", 3, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            s2s.sessionId = "not-a-session"
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, JSON.stringify(result));
                ok(s2s.sessionId && s2s.sessionId !== "not-a-session", "New session");
                resolve_test();
            })
        })
    })

    await asyncTest("SessionExpiry.MessageLevelRecovers", 4, () =>
    {
        let runs = 0
        let s2s = cannedContext(message =>
        {
            if (message.operation === "AUTHENTICATE") return CANNED_AUTH_OK
            return ++runs === 1 ? CANNED_EXPIRED_MESSAGE : CANNED_OK
        })
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript("canned"), (s2s, result) =>
            {
                equal(result && result.status, 200, JSON.stringify(result));
                equal(s2s.sent.join(","), "AUTH,canned,AUTH,canned", "Re-auth then resend");
                setImmediate(() =>
                {
                    equal(s2s.requestQueue.length, 0, "Queue empty");
                    resolve_test();
                })
            })
        })
    })

    await asyncTest("SessionExpiry.RetryLimit", 6, () =>
    {
        let s2s = cannedContext(message =>
        {
            if (message.operation === "AUTHENTICATE") return CANNED_AUTH_OK
            return message.data.scriptName === "expire" ? CANNED_EXPIRED_PACKET : CANNED_OK
        })
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript("expire"), (s2s, result) =>
            {
                equal(result && result.reason_code, 40365, JSON.stringify(result));
                equal(count(s2s.sent, "expire"), 4, "Sent once + 3 retries");
                equal(count(s2s.sent, "AUTH"), 4, "Authenticated once + 3 re-auths");
            })
            S2S.request(s2s, runScript("next"), (s2s, result) =>
            {
                equal(result && result.status, 200, "Next queued request runs: " + JSON.stringify(result));
                equal(s2s.retryCount, 0, "Retry count reset");
                resolve_test();
            })
        })
    })

    await asyncTest("SessionExpiry.ReauthFailureFailsQueue", 5, () =>
    {
        let auths = 0
        let s2s = cannedContext(message =>
        {
            if (message.operation === "AUTHENTICATE") return ++auths === 1 ? CANNED_AUTH_OK : CANNED_AUTH_FAIL
            return CANNED_EXPIRED_MESSAGE
        })
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            let doneCount = 0
            let onDone = (s2s, result) =>
            {
                equal(result && result.reason_code, 40001, "Gets the auth failure: " + JSON.stringify(result));
                if (++doneCount < 2) return
                equal(s2s.requestQueue.length, 0, "Queue cleared");
                equal(s2s.state, STATE_DISCONNECTED, "Disconnected");
                resolve_test();
            }
            S2S.request(s2s, runScript("current"), onDone)
            S2S.request(s2s, runScript("queued"), onDone)
        })
    })

    await asyncTest("SessionExpiry.OtherErrorsNotRetried", 5, () =>
    {
        let s2s = cannedContext(message =>
        {
            if (message.operation === "AUTHENTICATE") return CANNED_AUTH_OK
            if (message.data.scriptName === "message500") return { packetId: 1, status: 200, messageResponses: [{ status: 500, reason_code: 40300 }] }
            return { status: 500, reason_code: 40300 }
        })
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript("message500"), (s2s, result) =>
            {
                equal(result && result.status, 500, "Message-level 500: " + JSON.stringify(result));
            })
            S2S.request(s2s, runScript("packet500"), (s2s, result) =>
            {
                equal(result && result.status, 500, "Packet-level 500: " + JSON.stringify(result));
                equal(s2s.sent.join(","), "AUTH,message500,packet500", "No re-auth, no resend");
                equal(s2s.state, STATE_CONNECTED, "Still connected");
                resolve_test();
            })
        })
    })

    // ---- Callbacks ----

    await asyncTest("Callbacks.NullCallback", 2, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript(), null)
            S2S.request(s2s, runScript(), (s2s, result) =>
            {
                equal(result && result.status, 200, "Request after the null-callback one: " + JSON.stringify(result));
                resolve_test();
            })
        })
    })

    await asyncTest("Callbacks.ErrorReturnsJson", 6, () =>
    {
        let s2s = cannedContext(message =>
        {
            if (message.operation === "AUTHENTICATE") return CANNED_AUTH_OK
            if (message.data.scriptName === "network") return null
            return { status: 502 }
        })
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, runScript("network"), (s2s, result) =>
            {
                equal(typeof result, "object", "Network failure is JSON");
                equal(result && result.status, 900, JSON.stringify(result));
            })
            S2S.request(s2s, runScript("http502"), (s2s, result) =>
            {
                equal(result && result.status, 502, "HTTP error with no messages: " + JSON.stringify(result));

                // Auth with no response also calls back with JSON.
                let dead = cannedContext(() => null)
                S2S.authenticate(dead, (dead, result) =>
                {
                    equal(result && result.status, 900, "Auth network failure: " + JSON.stringify(result));
                    equal(dead.state, STATE_DISCONNECTED, "Disconnected");
                    resolve_test();
                })
            })
        })
    })

    // ---- Heartbeat ----

    await asyncTest("Heartbeat.KeepsSessionAlive", 3, () =>
    {
        let s2s = newContext(false)
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.request(s2s, { service: "heartbeat", operation: "HEARTBEAT" }, (s2s, result) =>
            {
                equal(result && result.status, 200, "Heartbeat: " + JSON.stringify(result));
                S2S.request(s2s, runScript(), (s2s, result) =>
                {
                    equal(result && result.status, 200, "Session still valid: " + JSON.stringify(result));
                    resolve_test();
                })
            })
        })
    })

    // ---- RTT ----

    await asyncTest("RTT.EnableAndReceive", 4, () => {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false)
        let channelID = GAME_ID + ":sy:mysyschannel"
        let postChatJSON = {
            service: "chat",
            operation: "SYS_POST_CHAT_MESSAGE",
            data: {
                channelId: channelID,
                content: {
                    text: "Hello World",
                    custom: {
                        somethingCustom: "wow"
                    }
                },
                recordInHistory: false,
                from: {
                    name: "Homer",
                    pic: "http://www.simpsons.test/homer.jpg"
                }
            }
        }
        let channelConnectJSON = {
            service: "chat",
            operation: "SYS_CHANNEL_CONNECT",
            data: {
                channelId: channelID,
                maxReturn: 10
            }
        }
        let msgReceived = false

        S2S.setLogEnabled(s2s, true)

        S2S.authenticate(s2s, (s2s, result) => {
            equal(result && result.status, 200, "Authenticate: " + JSON.stringify(result))

            S2S.enableRTT(s2s, onRTTEnabled, (error) => {
                console.log("enable RTT failed " + JSON.stringify(error))
                resolve_test()
            })
        })

        function onRTTEnabled() {
            equal(S2S.rttIsEnabled(), true, "RTT enabled")
            S2S.registerRTTRawCallback(onRTTCallbackReceived)

            S2S.request(s2s, channelConnectJSON, onChannelConnectRequestSuccess)
        }

        function onChannelConnectRequestSuccess() {
            S2S.request(s2s, postChatJSON, (s2s, result) => {
                console.log("Post Chat Msg Req success")
            })
        }

        function onRTTCallbackReceived(message) {
            if (message.service === "chat" && message.operation === "INCOMING") {
                msgReceived = true
            }

            equal(msgReceived, true, "Received chat message - " + JSON.stringify(message))

            S2S.disableRTT()

            equal(S2S.rttIsEnabled(), false, "RTT disabled")

            resolve_test()
        }
    })
    await asyncTest("RTT.Disable", 5, () =>
    {
        let s2s = newContext(false)
        let fail = (error) => { console.log("enable RTT failed " + JSON.stringify(error)); resolve_test() }
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, JSON.stringify(result));
            S2S.enableRTT(s2s, () =>
            {
                equal(S2S.rttIsEnabled(), true, "Enabled");
                S2S.disableRTT()
                equal(S2S.rttIsEnabled(), false, "Disabled");
                S2S.enableRTT(s2s, () =>
                {
                    equal(S2S.rttIsEnabled(), true, "Re-enabled");
                    S2S.disableRTT()
                    equal(S2S.rttIsEnabled(), false, "Disabled again");
                    resolve_test();
                }, fail)
            }, fail)
        })
    })
}

async function run_globalfilev3_tests()
{
    module("S2S", null, null);

    // Shared state: captured from SysCreateFolder and UploadGlobalFile responses
    var gfv3FolderTreeId = "";
    var gfv3FileId = "";
    var gfv3FileVersion = 1;
    // Unique per run so parallel runs on the same app don't collide.
    const gfv3Folder = "ut_" + require('crypto').randomBytes(6).toString('hex');
    const gfv3Renamed = gfv3Folder + "_renamed";

    // Test 1 (parity: dotnet #8): SysGetGlobalFileList
    await asyncTest("GlobalFileV3.GetGlobalFileList", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysGetGlobalFileList(s2s, "", true, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysGetGlobalFileList: " + JSON.stringify(result));
                // The tests below work inside s2s_test_folder; create it if this app doesn't have it yet.
                GFV3.sysLookupFolder(s2s, "s2s_test_folder", (s2s, result) =>
                {
                    if (result && result.status === 200) return resolve_test();
                    GFV3.sysCreateFolder(s2s, "", -1, "s2s_test_folder", "S2S integration test root", false, () => resolve_test());
                });
            });
        });
    });

    // Test 2 (parity: dotnet #9): SysLookupFolder
    await asyncTest("GlobalFileV3.LookupFolder", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysLookupFolder(s2s, "s2s_test_folder", (s2s, result) =>
            {
                equal(result && result.status, 200, "SysLookupFolder: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 3 (parity: dotnet #10): SysCreateFolder — captures treeId
    await asyncTest("GlobalFileV3.CreateFolder", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysCreateFolder(s2s, "s2s_test_folder", -1, gfv3Folder,
                "S2S integration test folder", false, (s2s, result) =>
            {
                if (result && result.status === 200 && result.data && result.data.createdTreeId) {
                    gfv3FolderTreeId = result.data.createdTreeId;
                }
                equal(result && result.status, 200, "SysCreateFolder: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 4 (parity: dotnet #11): UploadGlobalFile — captures fileId and version
    await asyncTest("GlobalFileV3.UploadGlobalFile", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.setLogEnabled(s2s, true);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            var fileData = Buffer.from("Hello from brainCloud S2S file upload test!");
            GFV3.uploadGlobalFile(s2s, gfv3FolderTreeId, "s2s_test_file.txt", true, fileData,
                (s2s, result) =>
            {
                if (result && result.status === 200 &&
                    result.data && result.data.fileDetails && result.data.fileDetails.fileDetails) {
                    var fd = result.data.fileDetails.fileDetails;
                    gfv3FileId = fd.fileId || gfv3FileId;
                    gfv3FileVersion = fd.version || gfv3FileVersion;
                }
                equal(result && result.status, 200, "UploadGlobalFile: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 5 (parity: dotnet #12): SysGetFileInfo
    await asyncTest("GlobalFileV3.GetFileInfo", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysGetFileInfo(s2s, gfv3FileId, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysGetFileInfo: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 6 (parity: dotnet #13): SysGetFileInfoSimple
    await asyncTest("GlobalFileV3.GetFileInfoSimple", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysGetFileInfoSimple(s2s, "s2s_test_folder/" + gfv3Folder, "s2s_test_file.txt",
                (s2s, result) =>
            {
                equal(result && result.status, 200, "SysGetFileInfoSimple: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 7 (parity: dotnet #14): SysCheckFilenameExists
    await asyncTest("GlobalFileV3.CheckFilenameExists", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysCheckFilenameExists(s2s, "s2s_test_folder/" + gfv3Folder, "s2s_test_file.txt",
                (s2s, result) =>
            {
                equal(result && result.status, 200, "SysCheckFilenameExists: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 8 (parity: dotnet #15): SysCheckFullpathFilenameExists
    await asyncTest("GlobalFileV3.CheckFullpathFilenameExists", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysCheckFullpathFilenameExists(s2s,
                "s2s_test_folder/" + gfv3Folder + "/s2s_test_file.txt", (s2s, result) =>
            {
                equal(result && result.status, 200,
                    "SysCheckFullpathFilenameExists: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 9 (parity: dotnet #16): SysGetGlobalCDNUrl
    await asyncTest("GlobalFileV3.GetGlobalCDNUrl", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysGetGlobalCDNUrl(s2s, gfv3FileId, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysGetGlobalCDNUrl: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 10 (parity: dotnet #17): SysCopyGlobalFile
    await asyncTest("GlobalFileV3.CopyGlobalFile", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysCopyGlobalFile(s2s, gfv3FileId, gfv3FileVersion, gfv3FolderTreeId, -1,
                "s2s_file_copy.txt", true, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysCopyGlobalFile: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 11 (parity: dotnet #18): SysMoveGlobalFile
    await asyncTest("GlobalFileV3.MoveGlobalFile", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysMoveGlobalFile(s2s, gfv3FileId, gfv3FileVersion, gfv3FolderTreeId, -1,
                "s2s_file_moved.txt", true, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysMoveGlobalFile: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 12 (parity: dotnet #19): SysRenameFolder
    await asyncTest("GlobalFileV3.RenameFolder", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysRenameFolder(s2s, gfv3FolderTreeId, -1, gfv3Renamed, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysRenameFolder: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 13 (parity: dotnet #20): SysDeleteGlobalFiles — cleanup files
    await asyncTest("GlobalFileV3.DeleteGlobalFiles", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysDeleteGlobalFiles(s2s, gfv3FolderTreeId,
                "s2s_test_folder/" + gfv3Renamed, -1, true, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysDeleteGlobalFiles: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Test 14 (parity: dotnet #21): SysDeleteFolder — cleanup folder
    await asyncTest("GlobalFileV3.DeleteFolder", 2, () =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, (s2s, result) =>
        {
            equal(result && result.status, 200, "Auth: " + JSON.stringify(result));
            GFV3.sysDeleteFolder(s2s, gfv3FolderTreeId,
                "s2s_test_folder/" + gfv3Renamed, -1, true, (s2s, result) =>
            {
                equal(result && result.status, 200, "SysDeleteFolder: " + JSON.stringify(result));
                resolve_test();
            });
        });
    });

    // Not a test: removes this run's folder if a step failed before DeleteFolder.
    await new Promise(resolve =>
    {
        let s2s = S2S.init(GAME_ID, SERVER_NAME, SERVER_SECRET, S2S_URL, false);
        S2S.authenticate(s2s, () =>
        {
            let names = [gfv3Folder, gfv3Renamed];
            let next = () =>
            {
                if (!names.length) return resolve();
                let path = "s2s_test_folder/" + names.shift();
                GFV3.sysLookupFolder(s2s, path, (s2s, found) =>
                {
                    let treeId = found && found.status === 200 && found.data && found.data.treeId;
                    if (!treeId) return next();
                    GFV3.sysDeleteFolder(s2s, treeId, path, -1, true, () => next());
                });
            };
            next();
        });
    });
}

// Runs fn with the given env vars set (undefined = unset), then restores them.
function withEnv(vars, fn)
{
    let saved = {}
    for (let key in vars)
    {
        saved[key] = process.env[key]
        if (vars[key] === undefined) delete process.env[key]
        else process.env[key] = vars[key]
    }
    try { return fn() }
    finally
    {
        for (let key in saved)
        {
            if (saved[key] === undefined) delete process.env[key]
            else process.env[key] = saved[key]
        }
    }
}

async function run_prl_logging_tests()
{
    module("S2S", null, null);

    // ---- PRL ----

    await asyncTest("PRL.IsPreReadyLaunch", 3, () =>
    {
        equal(withEnv({ PRE_READY_LAUNCH: "TRUE" }, PRL.isPreReadyLaunch), true, "TRUE");
        equal(withEnv({ PRE_READY_LAUNCH: "false" }, PRL.isPreReadyLaunch), false, "false");
        equal(withEnv({ PRE_READY_LAUNCH: undefined }, PRL.isPreReadyLaunch), false, "unset");
        resolve_test();
    })

    await asyncTest("PRL.GetTimeoutSecs", 4, () =>
    {
        equal(withEnv({ PRL_TIMEOUT_SECS: undefined, PRE_READY_LAUNCH_TIMEOUT_SECS: undefined }, PRL.getTimeoutSecs), 60, "default");
        equal(withEnv({ PRL_TIMEOUT_SECS: "15", PRE_READY_LAUNCH_TIMEOUT_SECS: "20" }, PRL.getTimeoutSecs), 15, "PRL_TIMEOUT_SECS wins");
        equal(withEnv({ PRL_TIMEOUT_SECS: undefined, PRE_READY_LAUNCH_TIMEOUT_SECS: "20" }, PRL.getTimeoutSecs), 20, "fallback var");
        equal(withEnv({ PRL_TIMEOUT_SECS: "abc", PRE_READY_LAUNCH_TIMEOUT_SECS: undefined }, PRL.getTimeoutSecs), 60, "not a number");
        resolve_test();
    })

    await asyncTest("PRL.ParseServerContext", 4, () =>
    {
        equal(withEnv({ SERVER_CONTEXT: '{"lobbyId":"1:2"}' }, PRL.parseServerContext).lobbyId, "1:2", "plain JSON");
        equal(withEnv({ SERVER_CONTEXT: "'{\\\"lobbyId\\\":\\\"1:2\\\"}'" }, PRL.parseServerContext).lobbyId, "1:2", "quoted + escaped");
        equal(JSON.stringify(withEnv({ SERVER_CONTEXT: undefined }, PRL.parseServerContext)), "{}", "unset");
        equal(JSON.stringify(withEnv({ SERVER_CONTEXT: "not json" }, PRL.parseServerContext)), "{}", "invalid");
        resolve_test();
    })

    // ---- Logging ----

    await asyncTest("Logging.SecretRedaction", 5, () =>
    {
        let lines = []
        let realLog = console.log
        // Swallowed, not echoed: the shown-secrets pass must not reach the test output.
        let capture = () => { lines = []; console.log = (...args) => lines.push(args.join(" ")) }
        let release = () => { console.log = realLog }

        let s2s = newContext(false)
        capture()
        S2S.authenticate(s2s, (s2s, result) =>
        {
            S2S.request(s2s, runScript(), () =>
            {
                release()
                let redacted = lines.join("\n")
                equal(result && result.status, 200, "Auth");
                ok(redacted.indexOf(SERVER_SECRET) < 0, "Server secret not logged");
                ok(redacted.indexOf(s2s.sessionId) < 0, "Session id not logged");
                ok(redacted.indexOf("[REDACTED]") >= 0, "Redaction marker logged");

                S2S.setShowSecretLogs(s2s, true)
                capture()
                S2S.request(s2s, runScript(), () =>
                {
                    release()
                    ok(lines.join("\n").indexOf(s2s.sessionId) >= 0, "Session id logged when enabled");
                    resolve_test();
                })
            })
        })
    })

    await asyncTest("Logging.LogCallback", 16, () =>
    {
        const https = require('https')
        const { EventEmitter } = require('events')

        // Canned https: reply is { error } or { statusCode, body }.
        let reply
        let realRequest = https.request
        https.request = (options, onResponse) =>
        {
            let req = new EventEmitter()
            req.write = () => {}
            req.end = () => setImmediate(() =>
            {
                if (reply.error) return req.emit("error", reply.error)
                let res = new EventEmitter()
                res.statusCode = reply.statusCode
                onResponse(res)
                res.emit("data", reply.body)
                res.emit("end")
            })
            return req
        }

        let lines = []
        let realLog = console.log
        let realError = console.error
        let capture = () => { lines = []; console.log = console.error = (...args) => lines.push(args.join(" ")) }
        let release = () => { console.log = realLog; console.error = realError }
        let finish = () => { release(); https.request = realRequest; resolve_test() }

        let s2s = S2S.init("00000", "canned", "canned-secret", "localhost", false)
        let entries = []
        S2S.setLogCallback(s2s, (context, entry) => entries.push(entry))
        let authOk = JSON.stringify(CANNED_AUTH_OK)

        // Errors reach the callback with logging disabled, and stay off the console.
        let down = new Error("canned down")
        reply = { error: down }
        capture()
        S2S.authenticate(s2s, (s2s, result) =>
        {
            release()
            equal(result && result.status, 900, "Transport error still calls back");
            equal(entries.length, 1, "One entry for the transport error");
            equal(entries[0] && entries[0].level, "error", "Transport error level");
            ok(!!entries[0] && entries[0].error === down, "Transport error object");
            equal(lines.length, 0, "Nothing on the console");

            entries = []
            reply = { statusCode: 502, body: '<html>{"serverSecret":"canned-secret"}' }
            S2S.authenticate(s2s, () =>
            {
                let entry = entries[0] || {}
                equal(entries.length, 1, "One entry for the parse error");
                equal(entry.level, "error", "Parse error level");
                equal(entry.statusCode, 502, "Parse error status code");
                ok(!!entry.responseBody && entry.responseBody.indexOf("canned-secret") < 0, "Response body redacted");

                // Verbose entries only with logging enabled.
                entries = []
                reply = { statusCode: 200, body: authOk }
                S2S.setLogEnabled(s2s, true)
                S2S.authenticate(s2s, (s2s, result) =>
                {
                    let recv = entries.find(e => e.message.indexOf("[S2S RECV") === 0) || {}
                    equal(result && result.status, 200, "Auth");
                    equal(entries.filter(e => e.level === "debug").length, 2, "Send and receive entries");
                    equal(recv.statusCode, 200, "Receive status code");
                    ok(entries.map(e => e.message).join("\n").indexOf("canned-secret") < 0, "Secret not in entries");
                    S2S.disconnect(s2s)

                    // A throwing logger falls back to the console and the request completes.
                    S2S.setLogCallback(s2s, () => { throw new Error("canned logger failure") })
                    capture()
                    S2S.authenticate(s2s, (s2s, result) =>
                    {
                        release()
                        S2S.disconnect(s2s)
                        equal(result && result.status, 200, "Request completes when the logger throws");
                        ok(lines.join("\n").indexOf("[S2S SEND") >= 0, "Falls back to the console");

                        let threw = false
                        try { S2S.setLogCallback(s2s, 42) } catch (e) { threw = e instanceof TypeError }
                        S2S.setLogCallback(s2s, null)
                        ok(threw && s2s.logCallback === null, "Rejects a non-function; null restores the console");
                        finish()
                    })
                })
            })
        })
    })
}

async function main()
{
    await run_tests();
    await run_globalfilev3_tests();
    await run_prl_logging_tests();

    console.log(((test_passed === test_count) ? "\x1b[32m[PASSED] " : "\x1b[31m[FAILED] ") + test_passed + "/" + test_count + " passed\x1b[0m");
    console.log(fail_log.join("\n"));

    process.exit(test_count - test_passed);
}

main();

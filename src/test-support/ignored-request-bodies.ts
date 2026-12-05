// The bodies, with their content type, that a route which ignores its body must accept without reading them.
export const IGNORED_REQUEST_BODIES = [
    ["a JSON body that is not JSON", { headers: { "content-type": "application/json" }, payload: "{bad" }],
    ["an empty body announced as JSON", { headers: { "content-type": "application/json" }, payload: "" }],
    ["a text body", { headers: { "content-type": "text/plain" }, payload: "bye" }],
    ["an XML body", { headers: { "content-type": "text/xml" }, payload: "<resource/>" }],
    ["a form body", { headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "id=1" }]
] as const;

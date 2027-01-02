// The bodies, with their content type, that a route which ignores its body must accept without reading them.
export const IGNORED_REQUEST_BODIES = [
    ["a JSON body that is not JSON", { headers: { "content-type": "application/json" }, payload: "{bad" }],
    ["an empty body announced as JSON", { headers: { "content-type": "application/json" }, payload: "" }],
    ["a text body", { headers: { "content-type": "text/plain" }, payload: "bye" }],
    ["an XML body", { headers: { "content-type": "text/xml" }, payload: "<resource/>" }],
    ["a form body", { headers: { "content-type": "application/x-www-form-urlencoded" }, payload: "id=1" }],
    ["a body whose content type is not a media type", { headers: { "content-type": "not a media type" }, payload: "bye" }],
    ["a body whose content type is empty", { headers: { "content-type": "" }, payload: "bye" }],
    ["an empty content type and no body", { headers: { "content-type": "" } }],
    ["a body without a content type", { headers: {}, payload: "bye" }]
] as const;

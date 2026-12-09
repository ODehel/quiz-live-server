// A multipart/form-data request as `inject` takes it, built by the platform itself: the boundary and the framing are the ones a real client sends.
export interface MultipartPart {
    name: string;
    value: string | Buffer;
    // A part with a filename is a file; without one, it is a text field.
    filename?: string;
    contentType?: string;
}

export async function multipartRequest(parts: MultipartPart[]): Promise<{ headers: { 'content-type': string }, payload: Buffer }> {
    const form = new FormData();
    for (const part of parts) {
        if (part.filename === undefined) {
            form.append(part.name, part.value.toString());
        } else {
            form.append(part.name, new Blob([typeof part.value === 'string' ? part.value : new Uint8Array(part.value)], part.contentType === undefined ? {} : { type: part.contentType }), part.filename);
        }
    }
    const response = new Response(form);
    return { headers: { 'content-type': response.headers.get('content-type') ?? '' }, payload: Buffer.from(await response.arrayBuffer()) };
}

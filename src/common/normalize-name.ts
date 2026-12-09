// A name is trimmed and its runs of blanks collapsed to one space before it is judged and stored (US-004/CA-2).
export function normalizeName(name: string): string {
    return name.trim().replace(/\s+/g, ' ');
}

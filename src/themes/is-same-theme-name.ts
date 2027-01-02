// US-004/CA-4 and CA-22: the case is ignored, accented letters included; the accents are not.
export function isSameThemeName(name: string, otherName: string): boolean {
    return name.localeCompare(otherName, undefined, { sensitivity: 'accent' }) === 0;
}

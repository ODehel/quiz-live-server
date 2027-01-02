// US-004/CA-4 and CA-22: the case is ignored, accented letters included; the accents are not. The locale is fixed: a Turkish system would tell « i » from « I ».
export function isSameThemeName(name: string, otherName: string): boolean {
    return name.localeCompare(otherName, 'fr', { sensitivity: 'accent' }) === 0;
}

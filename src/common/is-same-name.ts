// US-004/CA-4 and CA-22, US-005/CA-5, US-008/CA-4: the case is ignored, accented letters included; the accents are not. The locale is fixed: a Turkish system would tell « i » from « I ».
export function isSameName(name: string, otherName: string): boolean {
    return name.localeCompare(otherName, 'fr', { sensitivity: 'accent' }) === 0;
}

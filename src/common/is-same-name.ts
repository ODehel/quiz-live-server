// US-004/CA-4 and CA-22, US-005/CA-5, US-008/CA-4: the case is ignored, accented letters included; the accents are not. The locale is fixed: a Turkish system would tell « i » from « I ».
// One collator for every comparison: building one per call made a search through 10 000 titles cost about 50 ms.
const collator = new Intl.Collator('fr', { sensitivity: 'accent' });

export function isSameName(name: string, otherName: string): boolean {
    return collator.compare(name, otherName) === 0;
}

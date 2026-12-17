import { describe, expect, it, vi } from "vitest";
import { ThemeIdRule } from "./theme-id-rule";

const THEME_ID = "019d6cdd-0000-7000-8000-000000000001";

function ruleOf(wellFormed: boolean, known: boolean) {
    const uuidValidator = { validate: vi.fn().mockReturnValue(wellFormed) };
    const themeExistenceChecker = { exists: vi.fn().mockReturnValue(known) };
    return { rule: new ThemeIdRule(uuidValidator, themeExistenceChecker), uuidValidator, themeExistenceChecker };
}

describe("ThemeIdRule - what a theme_id must be to be accepted", () => {
    it("should judge the form with the UUID validator only", () => {
        const { rule, uuidValidator, themeExistenceChecker } = ruleOf(true, false);
        expect(rule.isWellFormed(THEME_ID)).toBe(true);
        expect(uuidValidator.validate).toHaveBeenCalledWith(THEME_ID);
        expect(themeExistenceChecker.exists).not.toHaveBeenCalled();
    });

    it("should judge the existence with the theme existence checker only", () => {
        const { rule, uuidValidator, themeExistenceChecker } = ruleOf(false, true);
        expect(rule.isKnown(THEME_ID)).toBe(true);
        expect(themeExistenceChecker.exists).toHaveBeenCalledWith(THEME_ID);
        expect(uuidValidator.validate).not.toHaveBeenCalled();
    });

    it("should accept a well-formed id of an existing theme", () => {
        expect(ruleOf(true, true).rule.isAcceptable(THEME_ID)).toBe(true);
    });

    it("should refuse a malformed id without asking whether the theme exists", () => {
        const { rule, themeExistenceChecker } = ruleOf(false, true);
        expect(rule.isAcceptable(THEME_ID)).toBe(false);
        expect(themeExistenceChecker.exists).not.toHaveBeenCalled();
    });

    it("should refuse a well-formed id of an unknown theme", () => {
        expect(ruleOf(true, false).rule.isAcceptable(THEME_ID)).toBe(false);
    });
});

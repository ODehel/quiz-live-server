import { UuidValidator } from "../common/uuid-validator.interface";
import { ThemeExistenceChecker } from "./theme-existence-checker.interface";

// What a theme_id must be to be accepted: a well-formed UUID, then the id of an existing theme.
// Each caller keeps its own error, and the update asks the two steps apart (decision #26).
export class ThemeIdRule {
    constructor(private uuidValidator: UuidValidator, private themeExistenceChecker: ThemeExistenceChecker) {
    }

    isWellFormed(themeId: string): boolean {
        return this.uuidValidator.validate(themeId);
    }

    isKnown(themeId: string): boolean {
        return this.themeExistenceChecker.exists(themeId);
    }

    isAcceptable(themeId: string): boolean {
        return this.isWellFormed(themeId) && this.isKnown(themeId);
    }
}

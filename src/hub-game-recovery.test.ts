import Database from 'better-sqlite3'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TEST_TIMEOUT_MS, workDirectory, useHubWorkDirectory, startHubOnFreePort, seedAccounts, requestAs, createTenQuestions, killProcessTree, waitForStandardOutput, type Hub } from './test-support/hub-process'

useHubWorkDirectory()

// US-019/CA-1 to CA-9 and CA-21 to CA-23 on the real process: a first hub creates the game, is stopped, then the base is left as a crash leaves it, and a second hub starts on the same base.
// The rules are proved by the tests of src/games/; here index.ts wires the recovery to the real repository and logger: the game is reopened before the hub listens, and the
// journal is written once it listens, so that a hub refused its port leaves nothing on its standard output (US-001 CA-8).
describe('hub recovery of a game left in a question (US-019)', () => {
    const ADMIN = { username: 'admin', password: 'an-admin-password-1' }
    const databasePath = () => join(workDirectory, 'hub.db')

    // A game of ten questions that a first hub created, then stopped: the base is as that hub left it.
    async function stoppedHubWithGame(): Promise<{ gameId: string, questionIds: string[] }> {
        seedAccounts(databasePath())
        const { hub, port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })
        const login = await fetch('https://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })
        const request = requestAs(port, (await login.json() as { token: string }).token)
        const questionIds = await createTenQuestions(request, 'MCQ')
        const quiz = await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: questionIds })).json() as { id: string }
        const game = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        killProcessTree(hub)
        await hub.exited
        return { gameId: game.id, questionIds }
    }

    // What a crash leaves: the status of the game, its index (4 unless given), and the saved answers of the first questions, each answered by both participants.
    function leaveGame(gameId: string, status: string, questionIds: string[], index = 4): void {
        const database = new Database(databasePath())
        try {
            database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = ?, GAM_CURRENT_QUESTION_INDEX = ? WHERE GAM_ID = ?").run(status, index, gameId)
            questionIds.forEach(questionId => [1, 2].forEach(order => database.prepare(`INSERT INTO T_GAME_ANSWER_GAA (GAA_ID, GAA_GAME_ID, GAA_QUESTION_ID, GAA_PARTICIPANT_ORDER, GAA_TIME_MS, GAA_CREATED_AT)
                VALUES (?, ?, ?, ?, 1000, '2026-12-23T21:00:00.000Z')`).run(`${questionId}-${order}`, gameId, questionId, order)))
        } finally {
            database.close()
        }
    }

    function gameRow(gameId: string): unknown {
        const database = new Database(databasePath(), { readonly: true })
        try {
            return database.prepare("SELECT GAM_STATUS AS status, GAM_CURRENT_QUESTION_INDEX AS question_index FROM T_GAME_GAM WHERE GAM_ID = ?").get(gameId)
        } finally {
            database.close()
        }
    }

    function logged(hub: Hub, event: string): Record<string, unknown> | undefined {
        return hub.standardOutput().split('\n').filter(line => line.includes(`"event":"${event}"`)).map(line => JSON.parse(line) as Record<string, unknown>)[0]
    }

    it('US-019/CA-2, CA-3 and CA-21 reopens the game left in a question at the question that was being played, and logs it once the hub listens', async () => {
        const { gameId, questionIds } = await stoppedHubWithGame()
        leaveGame(gameId, 'QUESTION_BUZZED', questionIds.slice(0, 2), 2)

        const { hub } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })

        expect(gameRow(gameId)).toEqual({ status: 'OPEN', question_index: 2 })
        await waitForStandardOutput(hub, '"event":"GAME_RECOVERED"')
        expect(logged(hub, 'GAME_RECOVERED')).toEqual(expect.objectContaining({ level: "INFO", event: 'GAME_RECOVERED', game_id: gameId, old_status: 'QUESTION_BUZZED', new_question_index: 2 }))
    }, TEST_TIMEOUT_MS)

    it('US-019/CA-3 does not play again a SPEED question that nobody won and that saved no answer, left in QUESTION_CLOSED (#276)', async () => {
        const { gameId, questionIds } = await stoppedHubWithGame()
        leaveGame(gameId, 'QUESTION_CLOSED', questionIds.slice(0, 1), 2)

        await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })

        expect(gameRow(gameId)).toEqual({ status: 'OPEN', question_index: 3 })
    }, TEST_TIMEOUT_MS)

    it('US-019/CA-3 leaves closed the game whose last question was corrected, and logs it recovered at that question (#276)', async () => {
        const { gameId, questionIds } = await stoppedHubWithGame()
        leaveGame(gameId, 'QUESTION_CLOSED', questionIds, 9)

        const { hub } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })

        expect(gameRow(gameId)).toEqual({ status: 'QUESTION_CLOSED', question_index: 9 })
        await waitForStandardOutput(hub, '"event":"GAME_RECOVERED"')
        expect(logged(hub, 'GAME_RECOVERED')).toEqual(expect.objectContaining({ game_id: gameId, old_status: 'QUESTION_CLOSED', new_question_index: 9 }))
    }, TEST_TIMEOUT_MS)

    it('US-019/CA-4 reopens a game whose first question is interrupted at the first question', async () => {
        const { gameId } = await stoppedHubWithGame()
        leaveGame(gameId, 'QUESTION_OPEN', [], 0)

        await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })

        expect(gameRow(gameId)).toEqual({ status: 'OPEN', question_index: 0 })
    }, TEST_TIMEOUT_MS)

    it.each(['PENDING', 'COMPLETED', 'IN_ERROR'])('US-019/CA-1, CA-5 to CA-7 and CA-22 leaves a game that is %s as it is, and logs that there is nothing to recover', async (status) => {
        const { gameId, questionIds } = await stoppedHubWithGame()
        leaveGame(gameId, status, questionIds.slice(0, 2))

        const { hub } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })

        expect(gameRow(gameId)).toEqual({ status, question_index: 4 })
        await waitForStandardOutput(hub, '"event":"GAME_RECOVERY_NONE"')
        expect(logged(hub, 'GAME_RECOVERY_NONE')).toEqual(expect.objectContaining({ level: "INFO", event: 'GAME_RECOVERY_NONE' }))
        expect(logged(hub, 'GAME_RECOVERED')).toBeUndefined()
    }, TEST_TIMEOUT_MS)

    it('US-019/CA-9 and CA-23 starts anyway when the write fails, logs the failure at ERROR and leaves the game as it was', async () => {
        const { gameId, questionIds } = await stoppedHubWithGame()
        leaveGame(gameId, 'QUESTION_OPEN', questionIds.slice(0, 2))
        const database = new Database(databasePath())
        try {
            database.prepare("CREATE TRIGGER REFUSE_REOPEN BEFORE UPDATE ON T_GAME_GAM BEGIN SELECT RAISE(ABORT, 'disk full'); END").run()
        } finally {
            database.close()
        }

        const { hub } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath() })

        await waitForStandardOutput(hub, '"event":"GAME_RECOVERY_FAILED"')
        expect(logged(hub, 'GAME_RECOVERY_FAILED')).toEqual(expect.objectContaining({ level: "ERROR", event: 'GAME_RECOVERY_FAILED', game_id: gameId, error: 'disk full' }))
        expect(gameRow(gameId)).toEqual({ status: 'QUESTION_OPEN', question_index: 4 })
    }, TEST_TIMEOUT_MS)
})

import Database from 'better-sqlite3'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { rawDataToString } from './websocket/raw-data-to-string'
import { describe, expect, it, vi } from 'vitest'
import { LOOPBACK_ONLY_NETWORK, TEST_TIMEOUT_MS, workDirectory, hubs, useHubWorkDirectory, startHubOnFreePort, seedAccounts, requestAs, createQuestions, createTenQuestions, uploadAs, JPEG, WAV, type Hub, type HubRequest, type QuestionType } from './test-support/hub-process'

useHubWorkDirectory()

// US-010/CA-1, CA-6, CA-7, CA-19, CA-20, CA-59, CA-60 and CA-65 to CA-68 on the real process: index.ts wires the game route to the real service and repositories of the hub (the same
// database as the quizzes). The rules are proved by the tests of src/games/; here the hub is seeded, the administrator logs in, a quiz is
// created from questions created by the real API, then a game is created for it and a second one is refused while the first is active; the game created is read back by its id; buzzers connect to the WebSocket of the hub, then the game is started and takes them in the order of their connection (the registry of the WebSocket route and the one the game reads are the same).
describe('hub games (US-010, US-011)', () => {
    const ADMIN = { username: 'admin', password: 'an-admin-password-1' }

    async function startSeededHub(overrides: Record<string, string | undefined> = {}): Promise<number> {
        const databasePath = join(workDirectory, 'hub.db')
        seedAccounts(databasePath)
        const { port } = await startHubOnFreePort({ SQLITE_DB_PATH: databasePath, ...overrides })
        return port
    }

    async function loginAs(port: number, credentials: { username: string, password: string }): Promise<string> {
        const login = await fetch('https://127.0.0.1:' + port + '/api/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) })
        return (await login.json() as { token: string }).token
    }

    async function startSeededHubAsAdmin(): Promise<HubRequest> {
        const port = await startSeededHub()
        return requestAs(port, await loginAs(port, ADMIN))
    }

    async function createQuizOfQuestions(request: HubRequest, questionIds: string[]): Promise<{ id: string }> {
        return await (await request('POST', '/api/v1/quizzes', { name: 'Culture générale', question_ids: questionIds })).json() as { id: string }
    }

    async function createQuizOf(request: HubRequest, type: QuestionType = 'SPEED', timeLimit = 30): Promise<{ id: string }> {
        return await createQuizOfQuestions(request, await createTenQuestions(request, type, timeLimit))
    }

    it('US-010/CA-1, CA-6 and CA-7 creates a game for a quiz of the hub, then refuses a second game and a game for an unknown quiz', async () => {
        const request = await startSeededHubAsAdmin()
        const quiz = await createQuizOf(request)

        const created = await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })
        const second = await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Charlie'] })
        const unknownQuiz = await request('POST', '/api/v1/games', { quiz_id: '018e4f5a-0000-0000-0000-000000000000', participants: ['Charlie'] })

        expect([created.status, await created.json()]).toEqual([201, {
            id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) as unknown,
            quiz_id: quiz.id, status: 'PENDING', created_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown, last_updated_at: null,
            participants: [{ order: 1, name: 'Alice' }, { order: 2, name: 'Bob' }]
        }])
        expect([second.status, await second.json()]).toEqual([409, { status: 409, error: 'ACTIVE_GAME_EXISTS', message: 'A game is already active. Delete it before creating a new one.' }])
        expect([unknownQuiz.status, (await unknownQuiz.json() as { error: string }).error]).toEqual([404, 'QUIZ_NOT_FOUND'])
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-19 and CA-20 reads the game it created by its id, and answers 404 for an id that is not the id of a game', async () => {
        const request = await startSeededHubAsAdmin()
        const quiz = await createQuizOf(request)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Zoé', 'Alice'] })).json() as { id: string }

        const read = await request('GET', '/api/v1/games/' + created.id)
        const unknown = await request('GET', '/api/v1/games/018e4f5a-0000-0000-0000-000000000000')

        expect([read.status, await read.json()]).toEqual([200, created])
        expect([unknown.status, await unknown.json()]).toEqual([404, { status: 404, error: 'NOT_FOUND', message: 'The requested game was not found.' }])
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-47 and CA-49 deletes the game of the hub, answers 404 to a game that is gone, and lets a new game be created', async () => {
        const request = await startSeededHubAsAdmin()
        const quiz = await createQuizOf(request)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }

        const deleted = await request('DELETE', '/api/v1/games/' + created.id)
        const deletedAgain = await request('DELETE', '/api/v1/games/' + created.id)
        const read = await request('GET', '/api/v1/games/' + created.id)
        const recreated = await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Charlie'] })

        expect([deleted.status, await deleted.text()]).toEqual([204, ''])
        expect([deletedAgain.status, await deletedAgain.json()]).toEqual([404, { status: 404, error: 'NOT_FOUND', message: 'The requested game was not found.' }])
        expect(read.status).toBe(404)
        expect(recreated.status).toBe(201)
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-15 to CA-18c lists the games of the hub, the most recent first, by pages, and answers 200 with an empty page when there is none', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request)
        const empty = await request('GET', '/api/v1/games')
        const older = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        // One active game at a time (CA-7): the first game is finished, as a later session will leave it, to let a second one be created.
        const database = new Database(join(workDirectory, 'hub.db'))
        database.prepare("UPDATE T_GAME_GAM SET GAM_STATUS = 'COMPLETED' WHERE GAM_ID = ?").run(older.id)
        database.close()
        const newer = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Zoé'] })).json() as { id: string }

        const all = await request('GET', '/api/v1/games')
        const secondPage = await request('GET', '/api/v1/games?page=2&limit=1')
        const tooMany = await request('GET', '/api/v1/games?limit=101')
        const pageZero = await request('GET', '/api/v1/games?page=0')

        expect([empty.status, await empty.json()]).toEqual([200, { data: [], page: 1, limit: 20, total: 0, total_pages: 0 }])
        expect([all.status, await all.json()]).toEqual([200, {
            data: [expect.objectContaining({ id: newer.id, status: 'PENDING' }), expect.objectContaining({ id: older.id, status: 'COMPLETED' })] as unknown[], page: 1, limit: 20, total: 2, total_pages: 1
        }])
        expect([secondPage.status, await secondPage.json()]).toEqual([200, { data: [expect.objectContaining({ id: older.id })] as unknown[], page: 2, limit: 1, total: 2, total_pages: 2 }])
        expect([tooMany.status, (await tooMany.json() as { error: string }).error]).toEqual([400, 'INVALID_PAGINATION'])
        expect([pageZero.status, (await pageZero.json() as { error: string }).error]).toEqual([400, 'INVALID_PAGINATION'])
    }, TEST_TIMEOUT_MS)

    it('US-010/CA-53 and CA-56 answers 401 to the list without a token, and 405 with Allow: GET, POST to a PUT on the games', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))

        const withoutToken = await fetch('https://127.0.0.1:' + port + '/api/v1/games')
        const put = await request('PUT', '/api/v1/games')

        expect([withoutToken.status, (await withoutToken.json() as { error: string }).error]).toEqual([401, 'UNAUTHORIZED'])
        expect([put.status, put.headers.get('Allow')]).toEqual([405, 'GET, POST'])
    }, TEST_TIMEOUT_MS)

    // A client connected as the hub's WebSocket route sees it: the authentication is the first message, the answer says it is registered.
    async function connectAs(port: number, credentials: { username: string, password: string }): Promise<WebSocket> {
        const token = await loginAs(port, credentials)
        const socket = new WebSocket('wss://127.0.0.1:' + port + '/ws')
        await new Promise<void>((done, fail) => {
            socket.once('error', fail)
            socket.once('message', () => done())
            socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        })
        return socket
    }

    // A buzzer that connects while a game is in progress is pushed game_resumed (US-019/CA-17): it listens from its very first message.
    async function connectBuzzerDuringGame(port: number, username: string, number: number): Promise<Inbox> {
        return await connectListening(port, { username, password: `a-buzzer-password-${number}` }, 'game_resumed')
    }

    async function connectBuzzer(port: number, username: string, number: number): Promise<WebSocket> {
        return await connectAs(port, { username, password: `a-buzzer-password-${number}` })
    }

    it('US-010/CA-59, CA-60 and CA-65 to CA-68 starts the game and assigns the buzzers connected to its participants in the order of their connection', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob', 'Charlie'] })).json() as { id: string }
        const buzzers = [await connectBuzzer(port, 'quiz_buzzer_03', 3), await connectBuzzer(port, 'quiz_buzzer_01', 1)]
        try {
            const started = await request('POST', '/api/v1/games/' + created.id + '/start')
            const again = await request('POST', '/api/v1/games/' + created.id + '/start')
            const read = await request('GET', '/api/v1/games/' + created.id)

            expect([started.status, await started.json()]).toEqual([200, {
                ...created, status: 'OPEN', last_updated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown,
                participants: [
                    { order: 1, name: 'Alice', buzzer_username: 'quiz_buzzer_03' }, { order: 2, name: 'Bob', buzzer_username: 'quiz_buzzer_01' }, { order: 3, name: 'Charlie', buzzer_username: null }
                ]
            }])
            expect([again.status, (await again.json() as { error: string }).error]).toEqual([422, 'INVALID_TRANSITION'])
            expect((await read.json() as { participants: object[] }).participants).toEqual([{ order: 1, name: 'Alice' }, { order: 2, name: 'Bob' }, { order: 3, name: 'Charlie' }])
        } finally {
            buzzers.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // US-009/CA-12 and CA-16 (decision #122) on the real process: the ten accounts of buzzers of the seed fill the cap of ten,
    // and the admin, the eleventh connection, is still accepted.
    it('US-009/CA-12 and CA-16 accepts the admin when ten buzzers are connected', async () => {
        const port = await startSeededHub()
        const buzzers: WebSocket[] = []
        try {
            for (let number = 1; number <= 10; number++) buzzers.push(await connectBuzzer(port, 'quiz_buzzer_' + String(number).padStart(2, '0'), number))
            const token = await loginAs(port, ADMIN)
            const admin = new WebSocket('wss://127.0.0.1:' + port + '/ws')
            buzzers.push(admin)
            const answer = await new Promise<{ type: string, role: string }>((done, fail) => {
                admin.once('error', fail)
                admin.once('close', code => fail(new Error('The admin was closed with code ' + code)))
                admin.once('message', data => done(JSON.parse(rawDataToString(data)) as { type: string, role: string }))
                admin.once('open', () => admin.send(JSON.stringify({ type: 'auth', token })))
            })
            expect(answer).toMatchObject({ type: 'auth_success', role: 'admin' })
        } finally {
            buzzers.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // A connected socket with what it receives from now on, the notices of the registry and the announcement of the start (US-010/CA-69, and its sound GAME_START, US-018/CA-7, proved on the assembled hub) left out.
    interface Inbox { socket: WebSocket, messages: { type: string }[] }

    function listenTo(socket: WebSocket): Inbox {
        const inbox: Inbox = { socket, messages: [] }
        socket.on('message', data => {
            const message = JSON.parse(rawDataToString(data)) as { type: string, sound_id?: string }
            const isStartSound = message.type === 'play_system_sound' && message.sound_id === 'GAME_START'
            if (!['buzzer_connected', 'buzzer_disconnected', 'game_started'].includes(message.type) && !isStartSound) inbox.messages.push(message)
        })
        return inbox
    }

    // The hub handles the messages of a socket in order: once its game_state_sync is back, everything it sent before to that socket is in the inbox.
    async function drain(inbox: Inbox): Promise<object[]> {
        inbox.socket.send(JSON.stringify({ type: 'request_game_state' }))
        await vi.waitFor(() => expect(inbox.messages.some(message => message.type === 'game_state_sync')).toBe(true), { timeout: 10_000 })
        return inbox.messages.splice(0).filter(message => message.type !== 'game_state_sync')
    }

    // What the hub pushes to a client that authenticates while a game is in progress: game_state_sync to the admin (US-019/CA-11), game_resumed to a buzzer (US-019/CA-17).
    // It is taken out of the inbox, so that the state which answers a request is the only one that drain waits for. The inbox listens before the authentication
    // (connectListening): a socket that starts listening after auth_success can miss the push, which follows it in the same chunk of data.
    async function takePushed(inbox: Inbox, type: string): Promise<Inbox> {
        await vi.waitFor(() => expect(inbox.messages.some(message => message.type === type)).toBe(true), { timeout: 10_000 })
        inbox.messages = inbox.messages.filter(message => message.type !== type)
        return inbox
    }

    const INVALID_STATE = { type: 'error', code: 'INVALID_STATE', message: 'This action is not allowed in the current game state.' }
    const FIRST_QUESTION_TITLE = { type: 'question_title', question_index: 0, question_type: 'MCQ', title: 'Quelle est la capitale numéro 1', time_limit: 30 }

    it('US-011/CA-2 and CA-4 to CA-7 announces the title of the first question to the buzzers and to the admin once the game is OPEN, and refuses it before the start and after the announcement', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request, 'MCQ')
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        const buzzers = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        const admin = listenTo(await connectAs(port, ADMIN))
        const sockets = [admin, ...buzzers].map(inbox => inbox.socket)
        try {
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const beforeStart = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            await request('POST', '/api/v1/games/' + created.id + '/start')
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const announced = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            const read = await request('GET', '/api/v1/games/' + created.id)
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const afterAnnouncement = [await drain(admin), ...await Promise.all(buzzers.map(drain))]

            expect(beforeStart).toEqual([[INVALID_STATE], [], []])
            expect(announced).toEqual([[FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE]])
            expect((await read.json() as { status: string }).status).toBe('QUESTION_TITLE')
            expect(afterAnnouncement).toEqual([[INVALID_STATE], [], []])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // US-016/CA-41 to CA-43 and CA-50 to CA-52 on the real process: index.ts gives the WebSocket route the base of the URL read from SERVER_BASE_URL, or the address
    // of the startup, and the pilot the media of the question; a buzzer then reads the file at the URL announced with its own token (CA-31).
    it.each([
        ['absent, on a machine without a non-loopback IPv4 interface', LOOPBACK_ONLY_NETWORK, (port: number) => 'https://localhost:' + port],
        ['set', { SERVER_BASE_URL: 'http://quiz.local:4000' }, () => 'http://quiz.local:4000']
    ])('US-016/CA-41 to CA-43 and CA-50 to CA-52 announces the image and the sound of the question to come to the buzzers and to the admin, as often as asked, then its title, when SERVER_BASE_URL is %s', async (_case, overrides, baseOf) => {
        const port = await startSeededHub(overrides)
        const token = await loginAs(port, ADMIN)
        const request = requestAs(port, token)
        const ids = await createTenQuestions(request, 'MCQ')
        const quiz = await createQuizOfQuestions(request, ids)
        await uploadAs(port, token, ids[0] ?? '', 'image', JPEG, 'image/jpeg')
        await uploadAs(port, token, ids[0] ?? '', 'audio', WAV, 'audio/wav')
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        const buzzers = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        const admin = listenTo(await connectAs(port, ADMIN))
        const path = '/uploads/questions/' + ids[0] + '-image.jpg'
        try {
            await request('POST', '/api/v1/games/' + created.id + '/start')
            admin.socket.send(JSON.stringify({ type: 'trigger_media', media: 'image' }))
            admin.socket.send(JSON.stringify({ type: 'trigger_media', media: 'image' }))
            admin.socket.send(JSON.stringify({ type: 'trigger_media', media: 'sound' }))
            const announced = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            const status = (await (await request('GET', '/api/v1/games/' + created.id)).json() as { status: string }).status
            admin.socket.send(JSON.stringify({ type: 'trigger_title' }))
            const titled = [await drain(admin), ...await Promise.all(buzzers.map(drain))]
            const file = await fetch('https://127.0.0.1:' + port + path, { headers: { Authorization: 'Bearer ' + await loginAs(port, { username: 'quiz_buzzer_01', password: 'a-buzzer-password-1' }) } })

            const image = { type: 'question_media', question_index: 0, media: 'image', url: baseOf(port) + path }
            const sound = { type: 'question_media', question_index: 0, media: 'sound', url: baseOf(port) + '/uploads/questions/' + ids[0] + '-audio.wav' }
            expect(announced).toEqual([[image, image, sound], [image, image, sound], [image, image, sound]])
            expect(status).toBe('OPEN')
            expect(titled).toEqual([[FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE], [FIRST_QUESTION_TITLE]])
            expect([file.status, file.headers.get('content-type'), Buffer.from(await file.arrayBuffer()).equals(JPEG)]).toEqual([200, 'image/jpeg', true])
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'QUESTION_MEDIA_SENT')).toHaveLength(3))
            expect(loggedEvents(hub, 'QUESTION_MEDIA_SENT').map(({ level, question_index, media, targets_reached }) => ({ level, question_index, media, targets_reached }))).toEqual([
                { level: "INFO", question_index: 0, media: 'image', targets_reached: 2 }, { level: "INFO", question_index: 0, media: 'image', targets_reached: 2 },
                { level: "INFO", question_index: 0, media: 'sound', targets_reached: 2 }
            ])
        } finally {
            [admin, ...buzzers].forEach(inbox => inbox.socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const FIRST_QUESTION_CHOICES = {
        type: 'question_choices', question_index: 0, choices: ['Paris', 'Lyon', 'Nice', 'Lille'], time_limit: 5,
        started_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown
    }
    const TIMER_END = { type: 'timer_end' }
    // The sound that a buzzer is told to play after the message of an event, on the same connection (US-018).
    const playSound = (soundId: string) => ({ type: 'play_system_sound', sound_id: soundId })
    const withResultSound = <Result extends { correct: boolean }>(result: Result) => [result, playSound(result.correct ? 'CORRECT_ANSWER' : 'WRONG_ANSWER')]

    it('US-011/CA-2, CA-9, CA-10, CA-12 and CA-13 reveals the choices of the question to the buzzers and to the admin once the title is announced, then sends timer_end to them when the time limit is over, and refuses the choices before the title and after them', async () => {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const quiz = await createQuizOf(request, 'MCQ', 5)
        const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: ['Alice', 'Bob'] })).json() as { id: string }
        const buzzers = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        const admin = listenTo(await connectAs(port, ADMIN))
        const inboxes = [admin, ...buzzers]
        const statusOfGame = async () => (await (await request('GET', '/api/v1/games/' + created.id)).json() as { status: string }).status
        const sendFromAdmin = async (type: string) => {
            admin.socket.send(JSON.stringify({ type }))
            return [await drain(admin), ...await Promise.all(buzzers.map(drain))]
        }
        try {
            await request('POST', '/api/v1/games/' + created.id + '/start')
            const beforeTitle = await sendFromAdmin('trigger_choices')
            await sendFromAdmin('trigger_title')
            const revealed = await sendFromAdmin('trigger_choices')
            const whileOpen = await statusOfGame()
            const afterChoices = await sendFromAdmin('trigger_choices')
            await vi.waitFor(() => expect(inboxes.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true, true]), { timeout: 10_000 })
            const expired = [await drain(admin), ...await Promise.all(buzzers.map(drain))]

            expect(beforeTitle).toEqual([[INVALID_STATE], [], []])
            expect(revealed).toEqual([[FIRST_QUESTION_CHOICES], [FIRST_QUESTION_CHOICES], [FIRST_QUESTION_CHOICES]])
            expect(whileOpen).toBe('QUESTION_OPEN')
            expect(afterChoices).toEqual([[INVALID_STATE], [], []])
            expect(expired).toEqual([[TIMER_END], [TIMER_END, playSound('TIMER_END')], [TIMER_END, playSound('TIMER_END')]])
            expect(await statusOfGame()).toBe('QUESTION_OPEN')
        } finally {
            inboxes.forEach(inbox => inbox.socket.close())
        }
    }, TEST_TIMEOUT_MS)

    async function createGameOfQuiz(request: HubRequest, participants: string[], timeLimit: number, type: QuestionType): Promise<{ id: string }> {
        const quiz = await createQuizOf(request, type, timeLimit)
        return await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants })).json() as { id: string }
    }

    const ANSWER_RECEIVED = { type: 'answer_received' }
    const FIRST_PLAYER_ANSWERED = { type: 'player_answered', participant_order: 1, participant_name: 'Alice', answer: 'B', time_ms: expect.any(Number) as unknown }

    interface LoggedEvent { event: string, level: string, [field: string]: unknown }

    function parseLogLine(line: string): LoggedEvent[] {
        try { return [JSON.parse(line) as LoggedEvent] } catch { return [] }
    }

    // The events of a name that the hub logged on its standard output as JSON (pino), the answers ignored by default; the startup messages are text and left out.
    function loggedEvents(hub: Hub, event = 'GAME_ANSWER_IGNORED'): LoggedEvent[] {
        return hub.standardOutput().split('\n').flatMap(parseLogLine).filter(entry => entry.event === event)
    }

    it('US-011/CA-14 to CA-16 and CA-18 to CA-22 acknowledges the answer of a buzzer to that buzzer alone and tells the admin who answered what, and ignores with a warning the answers given too early, twice, with another value than A to D, by a buzzer without participant, or after the timer', async () => {
        const { request, created, everyone, sockets, sendFrom } = await seatAliceAndBob(5)
        const { admin, alice, bob, late } = everyone
        const inboxes = Object.values(everyone)
        const answer = (value: unknown) => ({ type: 'answer', value })
        const nothing = [[], [], [], []]
        try {
            await sendFrom(admin, { type: 'trigger_title' })
            const beforeChoices = await sendFrom(alice, answer('A'))
            await sendFrom(admin, { type: 'trigger_choices' })
            const accepted = await sendFrom(alice, answer('B'))
            const twice = await sendFrom(alice, answer('C'))
            const invalid = await sendFrom(bob, answer('E'))
            const withoutParticipant = await sendFrom(late, answer('A'))
            const fromAdmin = await sendFrom(admin, answer('A'))
            await vi.waitFor(() => expect(inboxes.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true, true, true]), { timeout: 10_000 })
            await Promise.all(inboxes.map(drain))
            const afterTimer = await sendFrom(bob, answer('A'))
            const status = (await (await request('GET', '/api/v1/games/' + created.id)).json() as { status: string }).status

            expect(beforeChoices).toEqual(nothing)
            expect(accepted).toEqual([[FIRST_PLAYER_ANSWERED], [ANSWER_RECEIVED], [], []])
            expect([twice, invalid, withoutParticipant, fromAdmin, afterTimer]).toEqual([nothing, nothing, nothing, nothing, nothing])
            expect(status).toBe('QUESTION_OPEN')
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub)).toHaveLength(5))
            expect(loggedEvents(hub).map(({ level, reason, participant_order, game_id }) => ({ level, reason, participant_order, game_id }))).toEqual([
                { level: "WARN", reason: 'INVALID_STATE', participant_order: null, game_id: created.id },
                { level: "WARN", reason: 'DUPLICATE_ANSWER', participant_order: 1, game_id: created.id },
                { level: "WARN", reason: 'INVALID_VALUE', participant_order: 2, game_id: created.id },
                { level: "WARN", reason: 'UNKNOWN_PARTICIPANT', participant_order: null, game_id: created.id },
                { level: "WARN", reason: 'TIMER_EXPIRED', participant_order: 2, game_id: created.id }
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const ALL_ANSWERED = { type: 'all_answered' }

    // Alice and Bob have the buzzers 1 and 2 and the game is started; a third buzzer, without participant, connects after the start, then the admin.
    // sendFrom answers what each of admin, Alice, Bob and the third buzzer received. The sender is drained first: once its game_state_sync is back, the hub has handled its message, so every other client is drained after it.
    async function seatAliceAndBob(timeLimit: number, participants = ['Alice', 'Bob'], type: QuestionType = 'MCQ') {
        const port = await startSeededHub()
        const request = requestAs(port, await loginAs(port, ADMIN))
        const created = await createGameOfQuiz(request, participants, timeLimit, type)
        const [alice, bob] = [listenTo(await connectBuzzer(port, 'quiz_buzzer_01', 1)), listenTo(await connectBuzzer(port, 'quiz_buzzer_02', 2))]
        await request('POST', '/api/v1/games/' + created.id + '/start')
        const late = await connectBuzzerDuringGame(port, 'quiz_buzzer_03', 3)
        const admin = await connectListening(port, ADMIN)
        const everyone = { admin, alice, bob, late }
        const sendFrom = async (sender: Inbox, message: object) => {
            sender.socket.send(JSON.stringify(message))
            const senderMessages = await drain(sender)
            return await Promise.all(Object.values(everyone).map(async inbox => inbox === sender ? senderMessages : await drain(inbox)))
        }
        return { port, request, created, everyone, sockets: Object.values(everyone).map(inbox => inbox.socket), sendFrom }
    }

    // The choices of the first question are revealed.
    async function openFirstQuestion(timeLimit = 30, participants = ['Alice', 'Bob']) {
        const table = await seatAliceAndBob(timeLimit, participants)
        await table.sendFrom(table.everyone.admin, { type: 'trigger_title' })
        await table.sendFrom(table.everyone.admin, { type: 'trigger_choices' })
        return table
    }

    it('US-011/CA-17 tells the admin alone, once, that every required player has answered when the last buzzer connected answers, a buzzer without participant not being waited for', async () => {
        const { everyone, sockets, sendFrom } = await openFirstQuestion()
        const { alice, bob } = everyone
        try {
            const afterAlice = await sendFrom(alice, { type: 'answer', value: 'B' })
            const afterBob = await sendFrom(bob, { type: 'answer', value: 'C' })

            expect(afterAlice).toEqual([[FIRST_PLAYER_ANSWERED], [ANSWER_RECEIVED], [], []])
            expect(afterBob).toEqual([
                [{ type: 'player_answered', participant_order: 2, participant_name: 'Bob', answer: 'C', time_ms: expect.any(Number) as unknown }, ALL_ANSWERED],
                [], [ANSWER_RECEIVED], []
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-17 tells the admin alone that every required player has answered when the buzzer that had not answered disconnects, and does not tell it again when that buzzer reconnects and answers', async () => {
        const { port, everyone, sockets, sendFrom } = await openFirstQuestion()
        const { admin, alice, bob, late } = everyone
        try {
            const afterAlice = await sendFrom(alice, { type: 'answer', value: 'B' })
            bob.socket.close()
            await vi.waitFor(() => expect(admin.messages.map(message => message.type)).toContain('all_answered'))
            const afterBobLeft = [await drain(admin), await drain(alice), await drain(late)]
            const returning = await connectBuzzerDuringGame(port, 'quiz_buzzer_02', 2)
            sockets.push(returning.socket)
            const afterBobReturned = [await drain(admin), await drain(alice), (await drain(returning)).map(message => (message as { type: string }).type), await drain(late)]
            returning.socket.send(JSON.stringify({ type: 'answer', value: 'D' }))
            const afterBobAnswered = [await drain(returning), await drain(admin), await drain(alice), await drain(late)]

            expect(afterAlice).toEqual([[FIRST_PLAYER_ANSWERED], [ANSWER_RECEIVED], [], []])
            expect(afterBobLeft).toEqual([[ALL_ANSWERED], [], []])
            expect(afterBobReturned).toEqual([[], [], ['question_title', 'question_choices'], []])
            expect(afterBobAnswered).toEqual([
                [ANSWER_RECEIVED],
                [{ type: 'player_answered', participant_order: 2, participant_name: 'Bob', answer: 'D', time_ms: expect.any(Number) as unknown }],
                [], []
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // The client of the credentials, listening from its very first message: the answer to its authentication and what follows it are not lost to a listener set up late.
    // What the hub pushes to it while a game is in progress (the type given) is taken out of its inbox.
    async function connectListening(port: number, credentials: { username: string, password: string }, pushed = 'game_state_sync'): Promise<Inbox> {
        const token = await loginAs(port, credentials)
        const socket = new WebSocket('wss://127.0.0.1:' + port + '/ws')
        const inbox = listenTo(socket)
        await new Promise<void>((done, fail) => {
            socket.once('error', fail)
            socket.on('message', data => { if ((JSON.parse(rawDataToString(data)) as { type: string }).type === 'auth_success') done() })
            socket.once('open', () => socket.send(JSON.stringify({ type: 'auth', token })))
        })
        inbox.messages = inbox.messages.filter(message => message.type !== 'auth_success')
        return await takePushed(inbox, pushed)
    }

    // Resolves once the hub told the admin that a buzzer left: the hub has then handled the closing, evaluation of the answers included.
    function waitForBuzzerToLeave(admin: Inbox): Promise<void> {
        return new Promise(done => admin.socket.on('message', data => { if ((JSON.parse(rawDataToString(data)) as { type: string }).type === 'buzzer_disconnected') done() }))
    }

    const closed = (socket: WebSocket) => new Promise(done => socket.once('close', done))
    const answerOf = (value: string) => JSON.stringify({ type: 'answer', value })

    it('US-011/CA-17 tells the admin who authenticates after every required player has answered, once, and not again when a buzzer or the admin reconnects', async () => {
        const { port, request, created, everyone, sockets } = await openFirstQuestion()
        const { admin, alice, bob, late } = everyone
        try {
            admin.socket.close()
            await closed(admin.socket)
            await request('GET', '/api/v1/games/' + created.id)
            alice.socket.send(answerOf('A'))
            bob.socket.send(answerOf('B'))
            const whileNoAdmin = [await drain(alice), await drain(bob), await drain(late)]
            const arriving = await connectListening(port, ADMIN)
            sockets.push(arriving.socket)
            const onArrival = await drain(arriving)
            const bobLeft = waitForBuzzerToLeave(arriving)
            bob.socket.close()
            await bobLeft
            sockets.push(await connectBuzzer(port, 'quiz_buzzer_02', 2))
            const afterBuzzerReturned = await drain(arriving)
            arriving.socket.close()
            await closed(arriving.socket)
            const returning = await connectListening(port, ADMIN)
            sockets.push(returning.socket)

            expect(whileNoAdmin).toEqual([[ANSWER_RECEIVED], [ANSWER_RECEIVED], []])
            expect(onArrival).toEqual([ALL_ANSWERED])
            expect(afterBuzzerReturned).toEqual([])
            expect(await drain(returning)).toEqual([])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-17 and CA-21 tells the admin nothing when the buzzer that had not answered disconnects after timer_end', async () => {
        const { everyone, sockets, sendFrom } = await openFirstQuestion(5)
        const { admin, alice, bob } = everyone
        try {
            await sendFrom(alice, { type: 'answer', value: 'A' })
            await vi.waitFor(() => expect(admin.messages.some(message => message.type === 'timer_end')).toBe(true), { timeout: 10_000 })
            const bobLeft = waitForBuzzerToLeave(admin)
            bob.socket.close()
            await bobLeft

            expect(await drain(admin)).toEqual([TIMER_END])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const ANSWERS_PENDING = { type: 'error', code: 'ANSWERS_PENDING', message: 'Some players have not answered yet.' }
    const NOTHING = [[], [], [], []]

    // The result of a participant as its buzzer receives it: the correct answer of the questions of the hub is the first proposition, A.
    const resultOf = (playerAnswer: string | null, points: number, cumulativeScore: number) =>
        ({ type: 'question_result', correct_answer: 'A', player_answer: playerAnswer, correct: points > 0, points_earned: points, cumulative_score: cumulativeScore })
    const summaryOf = (results: object[], ranking: object[]) => ({ type: 'question_result_summary', correct_answer: 'A', results, ranking })
    const timed = (fields: object) => ({ time_ms: expect.any(Number) as unknown, ...fields })

    // What the hub saved for the questions of the game, by participant: the rows of T_GAME_ANSWER_GAA read from the database file of the hub.
    function savedAnswers(): object[] {
        const database = new Database(join(workDirectory, 'hub.db'), { readonly: true })
        try {
            return database.prepare(`SELECT GAA_GAME_ID AS game_id, GAA_QUESTION_ID AS question_id, GAA_PARTICIPANT_ORDER AS participant_order, GAA_ANSWER AS answer,
                GAA_TIME_MS AS time_ms, GAA_POINTS_EARNED AS points_earned, GAA_CUMULATIVE_SCORE AS cumulative_score, GAA_CREATED_AT AS created_at
                FROM T_GAME_ANSWER_GAA ORDER BY GAA_PARTICIPANT_ORDER`).all() as object[]
        } finally {
            database.close()
        }
    }

    // The question and the date the hub stored for the game, to compare with what it saved for the participants.
    function firstQuestionAndCloseDate(gameId: string): { question_id: string, closed_at: string } {
        const database = new Database(join(workDirectory, 'hub.db'), { readonly: true })
        try {
            const question = database.prepare("SELECT QST_ID FROM T_QUESTION_QST WHERE QST_TITLE = 'Quelle est la capitale numéro 1'").pluck().get() as string
            const closedAt = database.prepare('SELECT GAM_LAST_UPDATED_AT FROM T_GAME_GAM WHERE GAM_ID = ?').pluck().get(gameId) as string
            return { question_id: question, closed_at: closedAt }
        } finally {
            database.close()
        }
    }

    const statusOf = async (request: HubRequest, gameId: string) => (await (await request('GET', '/api/v1/games/' + gameId)).json() as { status: string }).status

    it('US-011/CA-23, CA-24, CA-27, CA-33 and CA-34 corrects the question when every required player has answered: one row for each participant, the right answer scored, the one without buzzer saved as absent, the game QUESTION_CLOSED, the result sent to the buzzer of each participant and the summary to the admin alone, and no timer_end afterwards', async () => {
        const { request, created, everyone, sockets, sendFrom } = await openFirstQuestion(5, ['Alice', 'Bob', 'Charlie'])
        const { admin, alice, bob } = everyone
        try {
            await sendFrom(alice, { type: 'answer', value: 'A' })
            const afterLastAnswer = await sendFrom(bob, { type: 'answer', value: 'C' })
            const corrected = await sendFrom(admin, { type: 'trigger_correction' })
            await new Promise(done => setTimeout(done, 5_500))   // absence test: the timer of 5 s, cancelled by the correction, must not fire
            const afterTheTimeLimit = await Promise.all(Object.values(everyone).map(drain))
            const { question_id, closed_at } = firstQuestionAndCloseDate(created.id)

            expect(afterLastAnswer[0]).toEqual([expect.objectContaining({ type: 'player_answered', participant_order: 2 }), ALL_ANSWERED])
            expect(corrected).toEqual([
                [summaryOf([
                    timed({ participant_order: 1, participant_name: 'Alice', answer: 'A', correct: true, points_earned: 10, cumulative_score: 10 }),
                    timed({ participant_order: 2, participant_name: 'Bob', answer: 'C', correct: false, points_earned: 0, cumulative_score: 0 }),
                    { participant_order: 3, participant_name: 'Charlie', answer: null, time_ms: 5000, correct: false, points_earned: 0, cumulative_score: 0 }
                ], [
                    { rank: 1, participant_name: 'Alice', cumulative_score: 10, total_time_ms: expect.any(Number) as unknown },
                    { rank: 2, participant_name: 'Bob', cumulative_score: 0, total_time_ms: expect.any(Number) as unknown },
                    { rank: 3, participant_name: 'Charlie', cumulative_score: 0, total_time_ms: 5000 }
                ])],
                withResultSound(resultOf('A', 10, 10)), withResultSound(resultOf('C', 0, 0)), []
            ])
            expect(afterTheTimeLimit).toEqual(NOTHING)
            expect(await statusOf(request, created.id)).toBe('QUESTION_CLOSED')
            expect(savedAnswers()).toEqual([
                { game_id: created.id, question_id, participant_order: 1, answer: 'A', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10, created_at: closed_at },
                { game_id: created.id, question_id, participant_order: 2, answer: 'C', time_ms: expect.any(Number) as unknown, points_earned: 0, cumulative_score: 0, created_at: closed_at },
                { game_id: created.id, question_id, participant_order: 3, answer: null, time_ms: 5000, points_earned: 0, cumulative_score: 0, created_at: closed_at }
            ])
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'GAME_QUESTION_SCORES_SAVED')).toHaveLength(1))
            expect(loggedEvents(hub, 'GAME_QUESTION_SCORES_SAVED').map(({ level, game_id, question_index, participants_count }) => ({ level, game_id, question_index, participants_count })))
                .toEqual([{ level: "INFO", game_id: created.id, question_index: 0, participants_count: 3 }])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-23, CA-28 and CA-29 refuses the correction with INVALID_STATE before the choices and after the correction, and with ANSWERS_PENDING while a required player has not answered, then accepts it when the last one answers', async () => {
        const { request, created, everyone, sockets, sendFrom } = await seatAliceAndBob(30)
        const { admin, alice, bob } = everyone
        try {
            const beforeTitle = await sendFrom(admin, { type: 'trigger_correction' })
            await sendFrom(admin, { type: 'trigger_title' })
            const beforeChoices = await sendFrom(admin, { type: 'trigger_correction' })
            await sendFrom(admin, { type: 'trigger_choices' })
            await sendFrom(alice, { type: 'answer', value: 'A' })
            const whileBobIsMissing = await sendFrom(admin, { type: 'trigger_correction' })
            const statusWhilePending = await statusOf(request, created.id)
            const rowsWhilePending = savedAnswers()
            await sendFrom(bob, { type: 'answer', value: 'B' })
            const corrected = await sendFrom(admin, { type: 'trigger_correction' })
            const again = await sendFrom(admin, { type: 'trigger_correction' })

            expect(beforeTitle).toEqual([[INVALID_STATE], [], [], []])
            expect(beforeChoices).toEqual([[INVALID_STATE], [], [], []])
            expect(whileBobIsMissing).toEqual([[ANSWERS_PENDING], [], [], []])
            expect(statusWhilePending).toBe('QUESTION_OPEN')
            expect(rowsWhilePending).toEqual([])
            expect(corrected).toEqual([
                [expect.objectContaining({ type: 'question_result_summary' })], withResultSound(resultOf('A', 10, 10)), withResultSound(resultOf('B', 0, 0)), []
            ])
            expect(again).toEqual([[INVALID_STATE], [], [], []])
            expect(await statusOf(request, created.id)).toBe('QUESTION_CLOSED')
            expect(savedAnswers()).toEqual([
                expect.objectContaining({ participant_order: 1, answer: 'A', points_earned: 10, cumulative_score: 10 }),
                expect.objectContaining({ participant_order: 2, answer: 'B', points_earned: 0, cumulative_score: 0 })
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-23, CA-29 and CA-34 refuses the correction with ANSWERS_PENDING until timer_end, then accepts it and saves the player who never answered with no answer and the time limit as time', async () => {
        const { request, created, everyone, sockets, sendFrom } = await openFirstQuestion(5)
        const { admin, alice } = everyone
        try {
            await sendFrom(alice, { type: 'answer', value: 'A' })
            const beforeTimerEnd = await sendFrom(admin, { type: 'trigger_correction' })
            await vi.waitFor(() => expect(admin.messages.some(message => message.type === 'timer_end')).toBe(true), { timeout: 10_000 })
            await Promise.all(Object.values(everyone).map(drain))
            const afterTimerEnd = await sendFrom(admin, { type: 'trigger_correction' })

            expect(beforeTimerEnd).toEqual([[ANSWERS_PENDING], [], [], []])
            expect(afterTimerEnd).toEqual([
                [expect.objectContaining({ type: 'question_result_summary' })], withResultSound(resultOf('A', 10, 10)), withResultSound(resultOf(null, 0, 0)), []
            ])
            expect(await statusOf(request, created.id)).toBe('QUESTION_CLOSED')
            expect(savedAnswers()).toEqual([
                expect.objectContaining({ participant_order: 1, answer: 'A', points_earned: 10, cumulative_score: 10 }),
                expect.objectContaining({ participant_order: 2, answer: null, time_ms: 5000, points_earned: 0, cumulative_score: 0 })
            ])
        } finally {
            sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // The game as the hub stored it: the question index and the status, read from its database file.
    function storedGame(gameId: string): { index: number, status: string } {
        const database = new Database(join(workDirectory, 'hub.db'), { readonly: true })
        try {
            return database.prepare('SELECT GAM_CURRENT_QUESTION_INDEX AS "index", GAM_STATUS AS status FROM T_GAME_GAM WHERE GAM_ID = ?').get(gameId) as { index: number, status: string }
        } finally {
            database.close()
        }
    }

    type Table = Awaited<ReturnType<typeof seatAliceAndBob>>

    // The question that is open is played: Alice gives the right answer, A, and Bob a wrong one, B; the admin corrects it, which closes it.
    async function answerAndCorrect({ everyone, sendFrom }: Table): Promise<void> {
        await sendFrom(everyone.alice, { type: 'answer', value: 'A' })
        await sendFrom(everyone.bob, { type: 'answer', value: 'B' })
        await sendFrom(everyone.admin, { type: 'trigger_correction' })
    }

    // Each of the questions is played from its title to its correction, the first from the open game, the next ones after trigger_next_question.
    async function playQuestions(table: Table, count: number): Promise<void> {
        for (let played = 0; played < count; played++) {
            if (played > 0) await table.sendFrom(table.everyone.admin, { type: 'trigger_next_question' })
            await table.sendFrom(table.everyone.admin, { type: 'trigger_title' })
            await table.sendFrom(table.everyone.admin, { type: 'trigger_choices' })
            await answerAndCorrect(table)
        }
    }

    it('US-011/CA-30 and CA-32 opens the second question when the admin asks for the next one after the correction, sends nothing to anyone, refuses it before the correction and again once the second question is announced, and announces the title of the second question', async () => {
        const table = await seatAliceAndBob(5)
        const { admin } = table.everyone
        try {
            await table.sendFrom(admin, { type: 'trigger_title' })
            await table.sendFrom(admin, { type: 'trigger_choices' })
            const whileOpen = await table.sendFrom(admin, { type: 'trigger_next_question' })
            await answerAndCorrect(table)
            const stateBefore = storedGame(table.created.id)
            const moved = await table.sendFrom(admin, { type: 'trigger_next_question' })
            const stateAfter = storedGame(table.created.id)
            const announced = await table.sendFrom(admin, { type: 'trigger_title' })
            const againAfterTitle = await table.sendFrom(admin, { type: 'trigger_next_question' })

            expect(whileOpen).toEqual([[INVALID_STATE], [], [], []])
            expect(stateBefore).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(moved).toEqual(NOTHING)
            expect(stateAfter).toEqual({ index: 1, status: 'OPEN' })
            expect(announced).toEqual([[{ ...FIRST_QUESTION_TITLE, question_index: 1, title: 'Quelle est la capitale numéro 2', time_limit: 5 }], [expect.objectContaining({ question_index: 1 })], [expect.anything()], [expect.anything()]])
            expect(againAfterTitle).toEqual([[INVALID_STATE], [], [], []])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-011/CA-31 completes the game when the admin asks for the next question after the tenth, writes COMPLETED, tells the admin and every buzzer, the one without participant included, the final ranking of the scores saved, and then refuses the next question for lack of an active game', async () => {
        const table = await seatAliceAndBob(5)
        const { admin } = table.everyone
        try {
            await playQuestions(table, 10)
            const stateBefore = storedGame(table.created.id)
            const completed = await table.sendFrom(admin, { type: 'trigger_next_question' })
            const stateAfter = storedGame(table.created.id)
            const again = await table.sendFrom(admin, { type: 'trigger_next_question' })

            const gameCompleted = {
                type: 'game_completed',
                ranking: [
                    { rank: 1, participant_name: 'Alice', cumulative_score: 100, total_time_ms: expect.any(Number) as unknown, buzzer_username: 'quiz_buzzer_01' },
                    { rank: 2, participant_name: 'Bob', cumulative_score: 0, total_time_ms: expect.any(Number) as unknown, buzzer_username: 'quiz_buzzer_02' }
                ]
            }
            expect(stateBefore).toEqual({ index: 9, status: 'QUESTION_CLOSED' })
            expect(completed).toEqual([[gameCompleted], ...[0, 1, 2].map(() => [gameCompleted, playSound('GAME_END')])])
            expect(stateAfter).toEqual({ index: 9, status: 'COMPLETED' })
            expect(again).toEqual([[INVALID_STATE], [], [], []])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    const SPEED_QUESTION_OPEN = {
        type: 'question_open', question_index: 0, question_type: 'SPEED', title: 'Quelle est la capitale numéro 1', time_limit: 5,
        started_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as unknown
    }
    const BUZZ_UNLOCKED = { type: 'buzz_unlocked', remaining_seconds: 5 }
    // The result of a participant of a SPEED question, as its buzzer receives it: the correct answer of the questions of the hub is Paris.
    const speedResultOf = (points: number) => ({ type: 'question_result', correct_answer: 'Paris', correct: false, points_earned: points, cumulative_score: points })
    const SPEED_WITHOUT_WINNER_SUMMARY = {
        type: 'question_result_summary', winner: null, buzzers: [],
        ranking: [{ rank: 1, participant_name: 'Alice', cumulative_score: 0, total_time_ms: 0 }, { rank: 1, participant_name: 'Bob', cumulative_score: 0, total_time_ms: 0 }]
    }
    const SPEED_ALICE_INVALIDATED_SUMMARY = {
        ...SPEED_WITHOUT_WINNER_SUMMARY, buzzers: [{ participant_order: 1, participant_name: 'Alice', status: 'invalidated', time_ms: 5000, points_earned: 0, cumulative_score: 0 }]
    }
    const SPEED_WON_BY_ALICE_SUMMARY = {
        type: 'question_result_summary',
        winner: { participant_order: 1, participant_name: 'Alice', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10 },
        buzzers: [{ participant_order: 1, participant_name: 'Alice', status: 'winner', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10 }],
        ranking: [{ rank: 1, participant_name: 'Alice', cumulative_score: 10, total_time_ms: expect.any(Number) as unknown }, { rank: 2, participant_name: 'Bob', cumulative_score: 0, total_time_ms: 0 }]
    }
    const BUZZ_ACCEPTED = { type: 'buzz_accepted', remaining_seconds: expect.any(Number) as unknown }
    const ALICE_LOCKED = { type: 'buzz_locked', buzzer_username: 'quiz_buzzer_01', participant_order: 1, participant_name: 'Alice', remaining_seconds: expect.any(Number) as unknown }

    // The questions of the quiz are all SPEED: Alice and Bob are seated, then the admin opens the first one.
    async function openFirstSpeedQuestion(timeLimit = 30) {
        const table = await seatAliceAndBob(timeLimit, ['Alice', 'Bob'], 'SPEED')
        await table.sendFrom(table.everyone.admin, { type: 'trigger_title' })
        return table
    }

    it('US-012/CA-1, CA-2, CA-4 and CA-5 opens a SPEED question at once on trigger_title: question_open to the admin and to every buzzer, no question_title, the game QUESTION_OPEN, then refuses a second trigger_title', async () => {
        const table = await seatAliceAndBob(5, ['Alice', 'Bob'], 'SPEED')
        const { admin } = table.everyone
        try {
            const opened = await table.sendFrom(admin, { type: 'trigger_title' })
            const state = storedGame(table.created.id)
            const again = await table.sendFrom(admin, { type: 'trigger_title' })

            expect(opened).toEqual([[SPEED_QUESTION_OPEN], [SPEED_QUESTION_OPEN], [SPEED_QUESTION_OPEN], [SPEED_QUESTION_OPEN]])
            expect(state).toEqual({ index: 0, status: 'QUESTION_OPEN' })
            expect(again).toEqual([[INVALID_STATE], [], [], []])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-14 to CA-18 locks the question on the first buzz of a participant: buzz_accepted to its buzzer, buzz_locked to the admin and to every other buzzer, QUESTION_BUZZED written, and ignores with a warning the buzz of a buzzer without participant, the buzz of a second one, and a buzz before the question is open', async () => {
        const table = await seatAliceAndBob(30, ['Alice', 'Bob'], 'SPEED')
        const { admin, alice, bob, late } = table.everyone
        try {
            const beforeOpen = await table.sendFrom(alice, { type: 'buzz' })
            await table.sendFrom(admin, { type: 'trigger_title' })
            const withoutParticipant = await table.sendFrom(late, { type: 'buzz' })
            const stateBefore = storedGame(table.created.id)
            const locked = await table.sendFrom(alice, { type: 'buzz' })
            const stateAfter = storedGame(table.created.id)
            const second = await table.sendFrom(bob, { type: 'buzz' })
            const fromAdmin = await table.sendFrom(admin, { type: 'buzz' })

            expect([beforeOpen, withoutParticipant, second, fromAdmin]).toEqual([NOTHING, NOTHING, NOTHING, NOTHING])
            expect(stateBefore).toEqual({ index: 0, status: 'QUESTION_OPEN' })
            expect(locked).toEqual([[ALICE_LOCKED], [BUZZ_ACCEPTED, playSound('BUZZ_PRESSED')], [ALICE_LOCKED, playSound('BUZZ_LOCKED')], [ALICE_LOCKED, playSound('BUZZ_LOCKED')]])
            expect(stateAfter).toEqual({ index: 0, status: 'QUESTION_BUZZED' })
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'GAME_BUZZ_IGNORED')).toHaveLength(3))
            expect(loggedEvents(hub, 'GAME_BUZZ_IGNORED').map(({ level, reason, participant_order, game_id }) => ({ level, reason, participant_order, game_id }))).toEqual([
                { level: "WARN", reason: 'INVALID_STATE', participant_order: null, game_id: table.created.id },
                { level: "WARN", reason: 'UNKNOWN_PARTICIPANT', participant_order: null, game_id: table.created.id },
                { level: "WARN", reason: 'INVALID_STATE', participant_order: null, game_id: table.created.id }
            ])
            expect(loggedEvents(hub, 'GAME_BUZZ_RECEIVED').map(({ level, game_id, question_index, participant_order, time_ms }) => ({ level, game_id, question_index, participant_order, time_ms })))
                .toEqual([{ level: "INFO", game_id: table.created.id, question_index: 0, participant_order: 1, time_ms: expect.any(Number) as unknown }])
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-41 refuses trigger_correction with INVALID_STATE while a SPEED question is open, with or without a buzz, and writes no row', async () => {
        const table = await openFirstSpeedQuestion()
        const { admin, alice } = table.everyone
        try {
            const whileOpen = await table.sendFrom(admin, { type: 'trigger_correction' })
            await table.sendFrom(alice, { type: 'buzz' })
            const afterBuzz = await table.sendFrom(admin, { type: 'trigger_correction' })

            expect(whileOpen).toEqual([[INVALID_STATE], [], [], []])
            expect(afterBuzz).toEqual([[INVALID_STATE], [], [], []])
            expect(savedAnswers()).toEqual([])
            expect(storedGame(table.created.id).status).toBe('QUESTION_BUZZED')
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-1, CA-10, CA-28, CA-31 and CA-32 closes the SPEED question nobody buzzed on when its time limit is over: timer_end then the results to the admin and to the buzzers of the participants, QUESTION_CLOSED, no row written, no buzz taken any more, then the next question opens', async () => {
        const table = await openFirstSpeedQuestion(5)
        const { admin, alice } = table.everyone
        const inboxes = Object.values(table.everyone)
        try {
            await vi.waitFor(() => expect(inboxes.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true, true, true]), { timeout: 10_000 })
            const expired = await Promise.all(inboxes.map(drain))
            const state = storedGame(table.created.id)
            const afterExpiry = await table.sendFrom(alice, { type: 'buzz' })
            const moved = await table.sendFrom(admin, { type: 'trigger_next_question' })

            expect(expired).toEqual([
                [TIMER_END, SPEED_WITHOUT_WINNER_SUMMARY], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END')]
            ])
            expect(state).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(savedAnswers()).toEqual([])
            expect(afterExpiry).toEqual(NOTHING)
            expect(moved).toEqual(NOTHING)
            expect(storedGame(table.created.id)).toEqual({ index: 1, status: 'OPEN' })
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-20, CA-27, CA-31 and CA-32 validates the answer of the buzzer that locked the question: its row alone, SPEED_WIN, with the points of the question, QUESTION_CLOSED, the results to the buzzers and the summary to the admin, then the next question opens', async () => {
        const table = await openFirstSpeedQuestion(5)
        const { admin, alice } = table.everyone
        try {
            await table.sendFrom(alice, { type: 'buzz' })
            const validated = await table.sendFrom(admin, { type: 'validate_answer' })
            const state = storedGame(table.created.id)
            const again = await table.sendFrom(admin, { type: 'validate_answer' })
            const moved = await table.sendFrom(admin, { type: 'trigger_next_question' })

            expect(validated).toEqual([[SPEED_WON_BY_ALICE_SUMMARY], withResultSound({ ...speedResultOf(10), correct: true }), withResultSound(speedResultOf(0)), []])
            expect(state).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(savedAnswers()).toEqual([expect.objectContaining({ participant_order: 1, answer: 'SPEED_WIN', time_ms: expect.any(Number) as unknown, points_earned: 10, cumulative_score: 10 })])
            expect(again).toEqual([[INVALID_STATE], [], [], []])
            expect(storedGame(table.created.id)).toEqual({ index: 1, status: 'OPEN' })
            expect(moved).toEqual(NOTHING)
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-12, CA-13, CA-19, CA-22 to CA-24 and CA-28 suspends the timer while a buzz holds the question, then runs it again with the time left once the answer is invalidated: buzz_unlocked, no buzz of the invalidated, timer_end and the results when it is over', async () => {
        const table = await openFirstSpeedQuestion(5)
        const { admin, alice, bob, late } = table.everyone
        try {
            await table.sendFrom(alice, { type: 'buzz' })
            await new Promise(done => setTimeout(done, 2_000))   // the judgement takes 2 s: the timer of 5 s that the buzz suspended must not expire at 5 s, nor count these 2 s
            const invalidated = await table.sendFrom(admin, { type: 'invalidate_answer' })
            const unlockedAt = Date.now()
            const state = storedGame(table.created.id)
            const buzzAgain = await table.sendFrom(alice, { type: 'buzz' })
            await vi.waitFor(() => expect([bob, late].map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual([true, true]), { timeout: 10_000 })
            const timerEndAfterMs = Date.now() - unlockedAt
            const expired = await Promise.all(Object.values(table.everyone).map(drain))

            expect(invalidated).toEqual([[BUZZ_UNLOCKED], [{ type: 'buzz_invalidated' }, playSound('BUZZ_INVALIDATED')], [BUZZ_UNLOCKED], [BUZZ_UNLOCKED]])
            expect(state).toEqual({ index: 0, status: 'QUESTION_OPEN' })
            expect(buzzAgain).toEqual(NOTHING)
            expect(timerEndAfterMs).toBeGreaterThanOrEqual(4_500)
            expect(expired).toEqual([
                [TIMER_END, SPEED_ALICE_INVALIDATED_SUMMARY], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END'), ...withResultSound(speedResultOf(0))], [TIMER_END, playSound('TIMER_END')]
            ])
            expect(storedGame(table.created.id)).toEqual({ index: 0, status: 'QUESTION_CLOSED' })
            expect(savedAnswers()).toEqual([])
            const hub = hubs.at(-1) as Hub
            await vi.waitFor(() => expect(loggedEvents(hub, 'GAME_BUZZ_IGNORED').map(({ reason, participant_order }) => ({ reason, participant_order }))).toEqual([{ reason: 'ALREADY_INVALIDATED', participant_order: 1 }]))
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    it('US-012/CA-12 sends no timer_end and closes nothing after the time limit once a buzz locked the question: the game stays QUESTION_BUZZED', async () => {
        const table = await openFirstSpeedQuestion(5)
        try {
            await table.sendFrom(table.everyone.alice, { type: 'buzz' })
            await new Promise(done => setTimeout(done, 5_500))   // absence test: after the 5 s nothing is sent nor written (the cancellation of the timer itself is proved on the route, not here)
            const afterTheTimeLimit = await Promise.all(Object.values(table.everyone).map(drain))

            expect(afterTheTimeLimit).toEqual(NOTHING)
            expect(storedGame(table.created.id).status).toBe('QUESTION_BUZZED')
        } finally {
            table.sockets.forEach(socket => socket.close())
        }
    }, TEST_TIMEOUT_MS)

    // US-008, US-010, US-011, US-012 and the decisions #116 to #122 on the real process: a whole game, from the REST calls that create it to the game_completed that ends it.
    // Four participants play the ten questions of a quiz that mixes four MCQ and six SPEED, all of a time limit of 5 s. Alice and Charlie play; Bob and Dana have a buzzer and never
    // answer nor buzz: the only way two participants share a rank, because the time of a MCQ answer or of a SPEED win is the one of the clock (decisions #119, #136). Bob and Dana
    // are required players of every MCQ, so each MCQ is corrected after its timer_end. Their buzzers connect between Alice's and Charlie's (3, 1, 4, 2), to prove the assignment by order of connection.
    // The game ends by its tenth question, not by a PUT (decision #121 left aside, see decision #156).
    describe('a whole game on the assembled hub', () => {
        const WHOLE_GAME_TIMEOUT_MS = 90_000
        const PLAYERS = ['Alice', 'Bob', 'Charlie', 'Dana']
        const BUZZER_NUMBERS = [3, 1, 4, 2]
        const SILENT_PLAYERS = ['Bob', 'Dana']
        const TIME_LIMIT_MS = 5000
        type Scores = Partial<Record<string, number>>
        type Verdict = 'validate' | 'invalidate'
        // The cumulative scores of Alice and Charlie once the question is corrected, written by hand: the oracle of the rules of points.
        type Turn = { type: 'MCQ', answers: Record<string, string>, scores: Scores } | { type: 'SPEED', buzzes: Array<[string, Verdict]>, scores: Scores }
        const TURNS: Turn[] = [
            { type: 'MCQ', answers: { Alice: 'A', Charlie: 'B' }, scores: { Alice: 10, Charlie: 0 } },
            { type: 'SPEED', buzzes: [['Charlie', 'invalidate'], ['Alice', 'validate']], scores: { Alice: 20, Charlie: 0 } },
            { type: 'MCQ', answers: { Alice: 'A', Charlie: 'A' }, scores: { Alice: 30, Charlie: 10 } },
            { type: 'SPEED', buzzes: [['Charlie', 'validate']], scores: { Alice: 30, Charlie: 20 } },
            { type: 'SPEED', buzzes: [['Alice', 'validate']], scores: { Alice: 40, Charlie: 20 } },
            { type: 'MCQ', answers: { Alice: 'A', Charlie: 'C' }, scores: { Alice: 50, Charlie: 20 } },
            { type: 'SPEED', buzzes: [['Charlie', 'validate']], scores: { Alice: 50, Charlie: 30 } },
            { type: 'SPEED', buzzes: [['Alice', 'invalidate'], ['Charlie', 'validate']], scores: { Alice: 50, Charlie: 40 } },
            { type: 'MCQ', answers: { Alice: 'D', Charlie: 'B' }, scores: { Alice: 50, Charlie: 40 } },
            { type: 'SPEED', buzzes: [['Alice', 'validate']], scores: { Alice: 60, Charlie: 40 } }
        ]
        const buzzerNameOf = (name: string) => 'quiz_buzzer_' + String(BUZZER_NUMBERS[PLAYERS.indexOf(name)]).padStart(2, '0')
        const orderOf = (name: string) => PLAYERS.indexOf(name) + 1
        const scoreOf = (scores: Scores, name: string) => scores[name] ?? 0
        // Indexing a list that the test built: a hole is a mistake of the test, not a case.
        const defined = <T>(value: T | undefined): T => {
            if (value === undefined) throw new Error('The test expected a value here.')
            return value
        }

        // The ranking of the game, whatever the question: Alice before Charlie (a higher score), both before Bob and Dana (they answered, so a shorter time than a MCQ without answer),
        // Bob and Dana with the same score and the same time, the same rank, in the order of the participants. The time of a player who answered is the clock's.
        const RANKED_PLAYERS: ReadonlyArray<readonly [string, number]> = [['Alice', 1], ['Charlie', 2], ['Bob', 3], ['Dana', 3]]
        const rankingOf = (scores: Scores, mcqPlayed: number) => RANKED_PLAYERS.map(([name, rank]) => ({
            rank, participant_name: name, cumulative_score: scoreOf(scores, name), total_time_ms: SILENT_PLAYERS.includes(name) ? TIME_LIMIT_MS * mcqPlayed : expect.any(Number) as unknown
        }))

        interface Hall { port: number, request: HubRequest, gameId: string, started: Response, admin: Inbox, players: Inbox[], everyone: Inbox[], received: object[][] }

        async function seatHall(): Promise<Hall> {
            const port = await startSeededHub({ MAX_REQUESTS_PER_MINUTE: '1000', NODE_NO_WARNINGS: '1' })
            const request = requestAs(port, await loginAs(port, ADMIN))
            const quiz = await createQuizOfQuestions(request, await createQuestions(request, TURNS.map(turn => turn.type), 5))
            const created = await (await request('POST', '/api/v1/games', { quiz_id: quiz.id, participants: PLAYERS })).json() as { id: string }
            const players: Inbox[] = []
            for (const number of BUZZER_NUMBERS) players.push(listenTo(await connectBuzzer(port, 'quiz_buzzer_' + String(number).padStart(2, '0'), number)))
            const started = await request('POST', '/api/v1/games/' + created.id + '/start')
            const admin = await connectListening(port, ADMIN)
            const everyone = [admin, ...players]
            return { port, request, gameId: created.id, started, admin, players, everyone, received: everyone.map((): object[] => []) }
        }

        // The message of a client, then what every client of the hall has received since the last message, kept in hall.received. The sender is drained first: once its game_state_sync is back, the hub has handled its message.
        async function send(hall: Hall, sender: Inbox, message: object): Promise<void> {
            sender.socket.send(JSON.stringify(message))
            const senderMessages = await drain(sender)
            const messages = await Promise.all(hall.everyone.map(async inbox => inbox === sender ? senderMessages : await drain(inbox)))
            hall.received.forEach((received, index) => received.push(...defined(messages[index])))
        }

        async function awaitTimerEnd(hall: Hall): Promise<void> {
            await vi.waitFor(() => expect(hall.everyone.map(inbox => inbox.messages.some(message => message.type === 'timer_end'))).toEqual(hall.everyone.map(() => true)), { timeout: 10_000 })
            const messages = await Promise.all(hall.everyone.map(drain))
            hall.received.forEach((received, index) => received.push(...defined(messages[index])))
        }

        const takeReceived = (hall: Hall): object[][] => hall.received.map(list => list.splice(0))
        const playerOf = (hall: Hall, name: string): Inbox => defined(hall.players[orderOf(name) - 1])

        async function playMcq(hall: Hall, answers: Record<string, string>): Promise<void> {
            await send(hall, hall.admin, { type: 'trigger_title' })
            await send(hall, hall.admin, { type: 'trigger_choices' })
            for (const name of PLAYERS.filter(player => player in answers)) await send(hall, playerOf(hall, name), { type: 'answer', value: answers[name] })
            await awaitTimerEnd(hall)
            await send(hall, hall.admin, { type: 'trigger_correction' })
        }

        async function playSpeed(hall: Hall, buzzes: Array<[string, Verdict]>): Promise<void> {
            await send(hall, hall.admin, { type: 'trigger_title' })
            for (const [name, verdict] of buzzes) {
                await send(hall, playerOf(hall, name), { type: 'buzz' })
                await send(hall, hall.admin, { type: verdict === 'validate' ? 'validate_answer' : 'invalidate_answer' })
            }
        }

        const titleOf = (index: number) => 'Quelle est la capitale numéro ' + (index + 1)

        // What the admin, then the buzzers of Alice, Bob, Charlie and Dana receive of a MCQ turn, from its title to its results.
        function mcqReception(index: number, answers: Record<string, string>, scores: Scores, previous: Scores, mcqPlayed: number): object[][] {
            const gained = (name: string) => scoreOf(scores, name) - scoreOf(previous, name)
            const opening = [{ ...FIRST_QUESTION_TITLE, question_index: index, title: titleOf(index), time_limit: 5 }, { ...FIRST_QUESTION_CHOICES, question_index: index }]
            const answered = PLAYERS.filter(name => name in answers)
            const line = (name: string) => ({
                participant_order: orderOf(name), participant_name: name, answer: answers[name] ?? null, time_ms: name in answers ? expect.any(Number) as unknown : TIME_LIMIT_MS,
                correct: gained(name) > 0, points_earned: gained(name), cumulative_score: scoreOf(scores, name)
            })
            const admin = [
                ...opening,
                ...answered.map(name => ({ type: 'player_answered', participant_order: orderOf(name), participant_name: name, answer: answers[name], time_ms: expect.any(Number) as unknown })),
                TIMER_END, summaryOf(PLAYERS.map(line), rankingOf(scores, mcqPlayed))
            ]
            const buzzers = PLAYERS.map(name => [
                ...opening, ...(name in answers ? [ANSWER_RECEIVED] : []), TIMER_END, playSound('TIMER_END'), ...withResultSound(resultOf(answers[name] ?? null, gained(name), scoreOf(scores, name)))
            ])
            return [admin, ...buzzers]
        }

        // What a viewer (null for the admin) receives when a buzzer buzzes and the admin judges it: the buzzer is accepted, the other buzzers are told it is locked, each followed by its sound,
        // the admin is told it is locked without a sound; invalidated, the buzzer is told so, then hears BUZZ_INVALIDATED, and the others that the buzzers are open again.
        function buzzEvents(viewer: string | null, buzzer: string, verdict: Verdict): object[] {
            const lockedForOthers = { type: 'buzz_locked', buzzer_username: buzzerNameOf(buzzer), participant_order: orderOf(buzzer), participant_name: buzzer, remaining_seconds: expect.any(Number) as unknown }
            const locked = viewer === buzzer ? [BUZZ_ACCEPTED, playSound('BUZZ_PRESSED')] : [lockedForOthers, ...(viewer === null ? [] : [playSound('BUZZ_LOCKED')])]
            if (verdict === 'validate') return locked
            return [...locked, ...(viewer === buzzer ? [{ type: 'buzz_invalidated' }, playSound('BUZZ_INVALIDATED')] : [{ type: 'buzz_unlocked', remaining_seconds: expect.any(Number) as unknown }])]
        }

        // What the admin, then the buzzers of Alice, Bob, Charlie and Dana receive of a SPEED turn: the question opens, the buzzes and their judgements, the results of the validated answer.
        function speedReception(index: number, buzzes: Array<[string, Verdict]>, scores: Scores, previous: Scores, mcqPlayed: number): object[][] {
            const gained = (name: string) => scoreOf(scores, name) - scoreOf(previous, name)
            const opening = { ...SPEED_QUESTION_OPEN, question_index: index, title: titleOf(index) }
            const winner = defined(buzzes.at(-1))[0]
            const entry = (name: string, status: string) => ({
                participant_order: orderOf(name), participant_name: name, status, time_ms: status === 'winner' ? expect.any(Number) as unknown : TIME_LIMIT_MS, points_earned: gained(name), cumulative_score: scoreOf(scores, name)
            })
            const summary = {
                type: 'question_result_summary', ranking: rankingOf(scores, mcqPlayed),
                winner: { participant_order: orderOf(winner), participant_name: winner, time_ms: expect.any(Number) as unknown, points_earned: gained(winner), cumulative_score: scoreOf(scores, winner) },
                buzzers: buzzes.map(([name, verdict]) => entry(name, verdict === 'validate' ? 'winner' : 'invalidated'))
            }
            const admin = [opening, ...buzzes.flatMap(([name, verdict]) => buzzEvents(null, name, verdict)), summary]
            const buzzers = PLAYERS.map(name => [
                opening, ...buzzes.flatMap(([buzzer, verdict]) => buzzEvents(name, buzzer, verdict)),
                ...withResultSound({ type: 'question_result', correct_answer: 'Paris', correct: name === winner, points_earned: gained(name), cumulative_score: scoreOf(scores, name) })
            ])
            return [admin, ...buzzers]
        }

        it('US-008/CA-1, US-010/CA-1, CA-59 and CA-68, US-011/CA-31 and US-012/CA-33 plays the ten questions of a game, four MCQ and six SPEED, with four buzzers assigned in the order of their connection, and ends it with game_completed: the final ranking to the admin and to every buzzer, COMPLETED, the scores saved', async () => {
            const hall = await seatHall()
            try {
                expect([hall.started.status, (await hall.started.json() as { status: string, participants: object[] })]).toEqual([200, expect.objectContaining({
                    status: 'OPEN',
                    participants: PLAYERS.map(name => ({ order: orderOf(name), name, buzzer_username: buzzerNameOf(name) }))
                })])

                let mcqPlayed = 0
                const winnerTimes: number[] = []   // the time of each SPEED winner, as the admin was told (US-012 CA-27, #145)
                for (const [index, turn] of TURNS.entries()) {
                    const previous = index === 0 ? {} : defined(TURNS[index - 1]).scores
                    if (index > 0) await send(hall, hall.admin, { type: 'trigger_next_question' })
                    if (turn.type === 'MCQ') await playMcq(hall, turn.answers)
                    else await playSpeed(hall, turn.buzzes)
                    mcqPlayed += turn.type === 'MCQ' ? 1 : 0
                    const expected = turn.type === 'MCQ' ? mcqReception(index, turn.answers, turn.scores, previous, mcqPlayed) : speedReception(index, turn.buzzes, turn.scores, previous, mcqPlayed)
                    const received = takeReceived(hall)
                    expect(received, 'question ' + (index + 1)).toEqual(expected)
                    if (turn.type === 'SPEED') winnerTimes.push((defined(received[0]).at(-1) as { winner: { time_ms: number } }).winner.time_ms)
                    expect(storedGame(hall.gameId), 'question ' + (index + 1)).toEqual({ index, status: 'QUESTION_CLOSED' })
                }

                await send(hall, hall.admin, { type: 'trigger_next_question' })
                const gameCompleted = { type: 'game_completed', ranking: rankingOf(defined(TURNS.at(-1)).scores, mcqPlayed).map(line => ({ ...line, buzzer_username: buzzerNameOf(line.participant_name) })) }
                const completed = takeReceived(hall)
                expect(completed).toEqual([[gameCompleted], ...hall.players.map(() => [gameCompleted, playSound('GAME_END')])])
                expect(await statusOf(hall.request, hall.gameId)).toBe('COMPLETED')
                expect(storedGame(hall.gameId)).toEqual({ index: 9, status: 'COMPLETED' })
                const saved = savedAnswers() as Array<{ participant_order: number, answer: string | null, time_ms: number, points_earned: number }>
                expect(saved).toHaveLength(PLAYERS.length * mcqPlayed + (TURNS.length - mcqPlayed))
                expect(PLAYERS.map(name => saved.filter(row => row.participant_order === orderOf(name)).reduce((sum, row) => sum + row.points_earned, 0))).toEqual([60, 0, 40, 0])
                expect(PLAYERS.map(name => saved.filter(row => row.participant_order === orderOf(name)).reduce((sum, row) => sum + (row.answer === null ? row.time_ms : 0), 0))).toEqual([0, 20_000, 0, 20_000])
                expect(saved.filter(row => row.answer === 'SPEED_WIN')).toHaveLength(6)
                // US-012 CA-27: the row of a SPEED winner keeps the time that the admin was told, within the time limit; US-011 CA-26 and #119: the total time of the final ranking is the sum of the saved times.
                const winnerRows = saved.filter(row => row.answer === 'SPEED_WIN').map(row => row.time_ms)
                expect(winnerRows.every(time => time > 0 && time <= TIME_LIMIT_MS)).toBe(true)
                expect([...winnerRows].sort((first, second) => first - second)).toEqual([...winnerTimes].sort((first, second) => first - second))
                const finalRanking = (defined(completed[0])[0] as { ranking: Array<{ participant_name: string, total_time_ms: number }> }).ranking
                expect(finalRanking.map(entry => entry.total_time_ms)).toEqual(finalRanking.map(entry => saved.filter(row => row.participant_order === orderOf(entry.participant_name)).reduce((sum, row) => sum + row.time_ms, 0)))
            } finally {
                hall.everyone.forEach(inbox => inbox.socket.close())
            }
        }, WHOLE_GAME_TIMEOUT_MS)
    })
})

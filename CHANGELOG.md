# Changelog

## [0.3.0](https://github.com/ODehel/quiz-live-server/compare/quiz-live-server-v0.2.0...quiz-live-server-v0.3.0) (2027-01-02)


### Features

* **logging:** delete the journals older than 30 days at startup ([#494](https://github.com/ODehel/quiz-live-server/issues/494)) ([431a56d](https://github.com/ODehel/quiz-live-server/commit/431a56d8cd98200c9fcd404313a6b82ba90b4c0e))

## [0.2.0](https://github.com/ODehel/quiz-live-server/compare/quiz-live-server-v0.1.1...quiz-live-server-v0.2.0) (2027-01-02)


### Features

* **logging:** keep the journal of each hub start in a file ([#493](https://github.com/ODehel/quiz-live-server/issues/493)) ([b9f1e36](https://github.com/ODehel/quiz-live-server/commit/b9f1e36ca051ebea94e64d084e4ebea5d8c09556))
* **logging:** write journal lines with a readable time and level ([#492](https://github.com/ODehel/quiz-live-server/issues/492)) ([4635226](https://github.com/ODehel/quiz-live-server/commit/46352262aeaed2201259c32b8bdbe38733a54c74))
* **release:** publish the hub image to GHCR at each release ([#491](https://github.com/ODehel/quiz-live-server/issues/491)) ([6ed2ff1](https://github.com/ODehel/quiz-live-server/commit/6ed2ff10b9966ef5876a421337413a6f587f1a04))


### Bug Fixes

* **common:** answer INVALID_JSON to unreadable bodies ([#487](https://github.com/ODehel/quiz-live-server/issues/487)) ([46d80f2](https://github.com/ODehel/quiz-live-server/commit/46d80f26c9acafd29511874847f779f91e124ca6))

## [0.1.1](https://github.com/ODehel/quiz-live-server/compare/quiz-live-server-v0.1.0...quiz-live-server-v0.1.1) (2027-01-02)


### Bug Fixes

* **names:** compare question titles and quiz names beyond ASCII ([#484](https://github.com/ODehel/quiz-live-server/issues/484)) ([30aaf94](https://github.com/ODehel/quiz-live-server/commit/30aaf94c3ac8aea3989371ea44cc3cb882120620))
* **quizzes:** refuse to update the quiz or the questions of the active game ([#481](https://github.com/ODehel/quiz-live-server/issues/481)) ([e4525a1](https://github.com/ODehel/quiz-live-server/commit/e4525a138748e6975f83e6983c4e2b04384e0971))
* **themes:** compare theme names case-insensitively beyond ASCII ([#482](https://github.com/ODehel/quiz-live-server/issues/482)) ([76b4228](https://github.com/ODehel/quiz-live-server/commit/76b4228ba57a80f20b9385c23a9417205aea37c4))

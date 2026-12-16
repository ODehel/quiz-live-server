import { describe, expect, it } from "vitest";
import { WsConnectionPolicy } from "./ws-connection-policy";

describe("Websocket connection policy", () => {
    it("admits a first attempt", () => {
        const wsConnectionPolicy: WsConnectionPolicy = new WsConnectionPolicy(15);
        const isAdmitted = wsConnectionPolicy.admit("192.168.1.100", new Date(2026, 8, 11, 17, 8, 20, 838));
        expect(isAdmitted).toBe(true);
    });
    it("admits each of the first 15 attempts in a minute", () => {
        const now = new Date(2026, 8, 12, 8, 27, 20, 500);
        const wsConnectionPolicy: WsConnectionPolicy = new WsConnectionPolicy(15);
        const admitted = Array.from({ length: 15 }, () => wsConnectionPolicy.admit("192.168.1.100", now));
        expect(admitted).toEqual(Array(15).fill(true));
    });
    it("refuses the 16th attempt", () => {
        const now = new Date(2026, 8, 12, 8, 27, 20, 500);
        const wsConnectionPolicy: WsConnectionPolicy = new WsConnectionPolicy(15);
        for (let index = 0; index < 15; index++) {
            wsConnectionPolicy.admit("192.168.1.100", now);
        }
        const isAdmitted = wsConnectionPolicy.admit("192.168.1.100", now);
        expect(isAdmitted).toBe(false);
    });
    it("admits the 16th attempt one minute later", () => {
        const now = new Date(2026, 8, 12, 8, 27, 20, 500);
        const later = new Date(2026, 8, 12, 8, 28, 20, 501);
        const wsConnectionPolicy: WsConnectionPolicy = new WsConnectionPolicy(15);
        for (let index = 0; index < 15; index++) {
            wsConnectionPolicy.admit("192.168.1.100", now);
        }
        const isAdmitted = wsConnectionPolicy.admit("192.168.1.100", later);
        expect(isAdmitted).toBe(true);
    });
    it("admits again exactly at the window boundary", () => {
        const now = new Date(2026, 8, 12, 8, 27, 20, 500);
        const later = new Date(2026, 8, 12, 8, 28, 20, 500);
        const wsConnectionPolicy: WsConnectionPolicy = new WsConnectionPolicy(15);
        for (let index = 0; index < 15; index++) {
            wsConnectionPolicy.admit("192.168.1.100", now);
        }
        const isAdmitted = wsConnectionPolicy.admit("192.168.1.100", later);
        expect(isAdmitted).toBe(true);
    });
    it.each([1, 3, 40])("US-009/CA-26 admits the attempts of a minute up to the ceiling of %i and refuses the next one", (ceiling) => {
        const now = new Date(2026, 8, 12, 8, 27, 20, 500);
        const wsConnectionPolicy: WsConnectionPolicy = new WsConnectionPolicy(ceiling);
        const admitted = Array.from({ length: ceiling + 1 }, () => wsConnectionPolicy.admit("192.168.1.100", now));
        expect(admitted).toEqual([...new Array<boolean>(ceiling).fill(true), false]);
    });
});

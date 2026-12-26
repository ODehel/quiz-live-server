import { NetworkInterfaceInfo } from "node:os";
import { describe, expect, it } from "vitest";
import { Network } from "./network.interface";
import { readServerBaseUrl } from "./read-server-base-url";

// A machine whose interfaces are the ones given.
const networkOf = (interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): Network => ({ networkInterfaces: () => interfaces });
const LAN = networkOf({
    eth0: [{ address: "192.168.1.42", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:01", internal: false, cidr: "192.168.1.42/24" }]
});

describe("US-016/CA-50 - The base of the URL of the media files is SERVER_BASE_URL when it is defined", () => {
    it.each([
        ["an address and a port", "http://192.168.1.10:3000"],
        ["a name, written as it is", "https://quiz.local"],
        ["a slash at its end, kept (decision #199)", "http://192.168.1.10:3000/"],
        ["blanks, which are not checked", "  "]
    ])("writes SERVER_BASE_URL with %s as it is, whatever the network", (_case, value) => {
        expect(readServerBaseUrl({ SERVER_BASE_URL: value }, 3000, LAN)).toBe(value);
    });
});

describe("US-016/CA-51 - Without SERVER_BASE_URL, the base is the address of the line of the startup", () => {
    const MACHINE = networkOf({
        lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }],
        eth0: [{ address: "fe80::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", mac: "00:00:00:00:00:01", internal: false, cidr: "fe80::1/64", scopeid: 1 }],
        wlan0: [{ address: "10.0.0.7", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:02", internal: false, cidr: "10.0.0.7/24" }],
        eth1: [{ address: "192.168.1.42", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:03", internal: false, cidr: "192.168.1.42/24" }]
    });

    it.each([
        ["absent", {}],
        ["empty, which counts as absent (decision #199)", { SERVER_BASE_URL: "" }]
    ])("uses https, the first IPv4 address that is not internal and the port when SERVER_BASE_URL is %s", (_case, source) => {
        expect(readServerBaseUrl(source, 8080, MACHINE)).toBe("https://10.0.0.7:8080");
    });

    it.each([
        ["no interface", {}],
        ["a loopback and a link-local IPv6 only", {
            lo: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }],
            eth0: [{ address: "fe80::1", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", mac: "00:00:00:00:00:01", internal: false, cidr: "fe80::1/64", scopeid: 1 }]
        }]
    ] as [string, NodeJS.Dict<NetworkInterfaceInfo[]>][])("falls back to https://localhost and the port, as the startup does, on a machine with %s", (_case, interfaces) => {
        expect(readServerBaseUrl({}, 3000, networkOf(interfaces))).toBe("https://localhost:3000");
    });
});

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

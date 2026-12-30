import fs from "node:fs";

// Inspect the namespace from inside the worker. netlink (including
// os.networkInterfaces()) is deliberately unavailable under our socket policy.
export function isolatedNetwork(io = fs) {
  const root = "/sys/class/net";
  const read = (file) => io.readFileSync(file, "utf8").trim();
  const names = new Set(io.readdirSync(root));
  if (!names.delete("lo") || read(root + "/lo/type") !== "772") return false;

  // The bonding driver adds this sysfs control file, even without any bonds.
  if (names.delete("bonding_masters")) {
    const file = root + "/bonding_masters";
    if (!io.lstatSync(file).isFile() || read(file) !== "") return false;
  }
  if (!names.size) return true;
  if (names.size !== 1 || !names.has("tunl0")) return false;

  // Unraid can create the IPIP fallback device even with Docker network none.
  // Require the unlinked, administratively down kernel default (IFF_NOARP
  // only). A name match or a down Ethernet interface is never sufficient.
  const tunnel = root + "/tunl0";
  if (
    io.realpathSync(tunnel) !== "/sys/devices/virtual/net/tunl0" ||
    read(tunnel + "/type") !== "768" ||
    read(tunnel + "/iflink") !== "0" ||
    read(tunnel + "/flags") !== "0x80" ||
    read(tunnel + "/operstate") !== "down"
  )
    return false;

  const routes = read("/proc/net/route").split("\n");
  if (routes.length !== 1 || !/^Iface\s+Destination\s+/.test(routes[0]))
    return false;
  for (const file of ["/proc/net/ipv6_route", "/proc/net/if_inet6"]) {
    try {
      if (
        read(file)
          .split("\n")
          .some((line) => line && !/\slo\s*$/.test(line))
      )
        return false;
    } catch (error) {
      // These files do not exist on kernels without IPv6 support.
      if (error.code !== "ENOENT") throw error;
    }
  }
  return true;
}

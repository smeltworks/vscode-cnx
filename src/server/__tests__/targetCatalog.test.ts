import { describe, expect, it } from "vitest";
import { parseTargetCatalog } from "../targetCatalog";

const CATALOG = `// sample catalog
struct TargetDescription {
    string<24> name;
    u8 word_size;
    bool big_endian;
    bool interrupt_mask;
    string<32> toolchain_triple;
    string<16> toolchain_cpu;
    string<16> host_platform;
}

TargetDescription CORTEX_M7 <- {
    name: "cortex-m7",
    word_size: 32,
    big_endian: false,
    interrupt_mask: true,
    toolchain_triple: "",
    toolchain_cpu: "",
    host_platform: "linux-x64"
};
TargetAlias TEENSY41 <- { name: "teensy41", target: "cortex-m7" };
TargetDescription CORTEX_M0_PLUS <- {
    name: "cortex-m0+",
    word_size: 32,
    big_endian: false,
    interrupt_mask: false,
    toolchain_triple: "",
    toolchain_cpu: "",
    host_platform: ""
};
`;

describe("parseTargetCatalog", () => {
  it("reads pragma keys from the description schema, skipping metadata", () => {
    expect(parseTargetCatalog(CATALOG, "linux-x64").pragmaKeys).toEqual([
      "target",
      "word_size",
      "big_endian",
      "interrupt_mask",
    ]);
  });

  it("reads descriptions and aliases in compiler order, then host", () => {
    expect(parseTargetCatalog(CATALOG, "linux-x64").targetNames).toEqual([
      "cortex-m7",
      "cortex-m0+",
      "teensy41",
      "host",
    ]);
  });

  it("omits host when no catalog row describes the machine", () => {
    expect(parseTargetCatalog(CATALOG, "darwin-arm64").targetNames).toEqual([
      "cortex-m7",
      "cortex-m0+",
      "teensy41",
    ]);
  });
});

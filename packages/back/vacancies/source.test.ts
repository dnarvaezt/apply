import { describe, expect, it } from "vitest";
import { vacancySource } from "./source.ts";

describe("vacancySource (REQ-004, #111)", () => {
  it("es manual cuando la vacante se creó en modo manual, incluso con URL", () => {
    expect(vacancySource({ manual: true, sourceUrl: null })).toBe("manual");
    expect(vacancySource({ manual: true, sourceUrl: "https://example.com/j" })).toBe("manual");
    expect(vacancySource({ manual: false, sourceUrl: "https://example.com/j" })).toBe("url");
  });
  it("es image si la vacante vino de una imagen, aunque no tenga URL", () => {
    expect(vacancySource({ fromImage: true, sourceUrl: null })).toBe("image");
  });
  it("conserva url y text en los demás casos", () => {
    expect(vacancySource({ sourceUrl: "https://example.com/j" })).toBe("url");
    expect(vacancySource({ sourceUrl: null })).toBe("text");
    expect(vacancySource({ fromImage: false, sourceUrl: "https://example.com/j" })).toBe("url");
    expect(vacancySource({ fromImage: false, sourceUrl: null })).toBe("text");
  });
});

import { describe, expect, it } from "vitest";
import { buildCalibrationReport } from "./calibration.js";

describe("buildCalibrationReport", () => {
  it("reports insufficient sample below 10 scored applications", () => {
    const report = buildCalibrationReport([
      { fit: 0.88, outcomes: [{ kind: "interview" }] },
      { fit: 0.72, outcomes: [] },
    ]);
    expect(report.verdict).toBe("insufficient");
    expect(report.totalScored).toBe(2);
    expect(report.liftPoints).toBeNull();
  });

  it("detects predictive lift when 75%+ matches earn higher reply/interview rates", () => {
    const rows = [
      // 6 high-fit applications: 4 replies/interviews (67%)
      { fit: 0.91, outcomes: [{ kind: "interview" as const }] },
      { fit: 0.87, outcomes: [{ kind: "offer" as const }] },
      { fit: 0.85, outcomes: [{ kind: "reply" as const }] },
      { fit: 0.80, outcomes: [{ kind: "interview" as const }] },
      { fit: 0.78, outcomes: [{ kind: "rejection" as const }] },
      { fit: 0.76, outcomes: [] },
      // 6 lower-fit applications: 1 reply (17%)
      { fit: 0.72, outcomes: [{ kind: "reply" as const }] },
      { fit: 0.70, outcomes: [{ kind: "rejection" as const }] },
      { fit: 0.68, outcomes: [] },
      { fit: 0.62, outcomes: [] },
      { fit: 0.58, outcomes: [{ kind: "rejection" as const }] },
      { fit: 0.55, outcomes: [] },
    ];
    const report = buildCalibrationReport(rows);
    expect(report.verdict).toBe("predictive");
    expect(report.liftPoints).toBe(50);
    expect(report.bands.find((b) => b.id === "85+")?.interviews).toBe(2);
    expect(report.bands.find((b) => b.id === "85+")?.replyRate).toBe(1);
  });

  it("detects flat or inverted calibration when lower-fit applications convert higher", () => {
    const rows = [
      { fit: 0.88, outcomes: [] },
      { fit: 0.86, outcomes: [] },
      { fit: 0.82, outcomes: [] },
      { fit: 0.79, outcomes: [] },
      { fit: 0.76, outcomes: [] },
      { fit: 0.70, outcomes: [{ kind: "reply" as const }] },
      { fit: 0.68, outcomes: [{ kind: "interview" as const }] },
      { fit: 0.66, outcomes: [{ kind: "reply" as const }] },
      { fit: 0.60, outcomes: [] },
      { fit: 0.58, outcomes: [] },
    ];
    const report = buildCalibrationReport(rows);
    expect(report.verdict).toBe("inverted");
    expect(report.liftPoints).toBeLessThan(0);
  });
});

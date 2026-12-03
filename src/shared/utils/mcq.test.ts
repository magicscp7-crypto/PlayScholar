import { Rating } from "ts-fsrs";
import { describe, expect, it } from "vitest";
import { createOptionOrder, resolveConfidenceGrade } from "./mcq";

describe("createOptionOrder", () => {
  it("returns an empty array for count <= 0", () => {
    expect(createOptionOrder(0)).toEqual([]);
    expect(createOptionOrder(-3)).toEqual([]);
  });

  it("returns a permutation of [0, 1, 2, 3] for count = 4", () => {
    const order = createOptionOrder(4);
    expect(order).toHaveLength(4);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
  });

  it("produces a reproducible order when given a deterministic rng", () => {
    const createSeededRng = () => {
      const sequence = [0.1, 0.7, 0.3, 0.9];
      let index = 0;
      return () => {
        const value = sequence[index % sequence.length];
        index += 1;
        return value;
      };
    };

    const first = createOptionOrder(4, createSeededRng());
    const second = createOptionOrder(4, createSeededRng());

    expect(first).toEqual(second);
    expect([...first].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
  });
});

describe("resolveConfidenceGrade", () => {
  it("gives precedence to manual override", () => {
    expect(
      resolveConfidenceGrade({
        isCorrect: false,
        confidence: "confident",
        elapsedMs: 30000,
        override: Rating.Easy,
      }),
    ).toEqual({
      grade: Rating.Easy,
      highConfidenceMiss: false,
    });
  });

  it("grades wrong + confident as Again with highConfidenceMiss true", () => {
    expect(
      resolveConfidenceGrade({
        isCorrect: false,
        confidence: "confident",
        elapsedMs: 3000,
      }),
    ).toEqual({
      grade: Rating.Again,
      highConfidenceMiss: true,
    });
  });

  it("grades wrong + guess as Again with highConfidenceMiss false", () => {
    expect(
      resolveConfidenceGrade({
        isCorrect: false,
        confidence: "guess",
        elapsedMs: 3000,
      }),
    ).toEqual({
      grade: Rating.Again,
      highConfidenceMiss: false,
    });
  });

  it("grades correct + guess + fast as Hard", () => {
    expect(
      resolveConfidenceGrade({
        isCorrect: true,
        confidence: "guess",
        elapsedMs: 3000,
      }),
    ).toEqual({
      grade: Rating.Hard,
      highConfidenceMiss: false,
    });
  });

  it("grades correct + confident + slow as Hard", () => {
    expect(
      resolveConfidenceGrade({
        isCorrect: true,
        confidence: "confident",
        elapsedMs: 25000,
      }),
    ).toEqual({
      grade: Rating.Hard,
      highConfidenceMiss: false,
    });
  });

  it("grades correct + confident + fast as Good", () => {
    expect(
      resolveConfidenceGrade({
        isCorrect: true,
        confidence: "confident",
        elapsedMs: 3000,
      }),
    ).toEqual({
      grade: Rating.Good,
      highConfidenceMiss: false,
    });
  });
});

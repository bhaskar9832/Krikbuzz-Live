import { describe, expect, it } from 'vitest';
import { PredictionBucket } from '@prisma/client';
import {
  calculatePredictionPoints,
  getBucketForRuns,
} from '../src/modules/predictions/predictions.engine.js';

describe('predictions.engine', () => {
  it('maps runs to the correct prediction bucket', () => {
    expect(getBucketForRuns(0)).toBe(PredictionBucket.BUCKET_0_5);
    expect(getBucketForRuns(5)).toBe(PredictionBucket.BUCKET_0_5);
    expect(getBucketForRuns(6)).toBe(PredictionBucket.BUCKET_6_10);
    expect(getBucketForRuns(10)).toBe(PredictionBucket.BUCKET_6_10);
    expect(getBucketForRuns(11)).toBe(PredictionBucket.BUCKET_11_PLUS);
    expect(getBucketForRuns(24)).toBe(PredictionBucket.BUCKET_11_PLUS);
  });

  it('awards 10 for exact, 3 for adjacent, and 0 otherwise', () => {
    expect(
      calculatePredictionPoints(PredictionBucket.BUCKET_6_10, PredictionBucket.BUCKET_6_10)
    ).toBe(10);
    expect(
      calculatePredictionPoints(PredictionBucket.BUCKET_0_5, PredictionBucket.BUCKET_6_10)
    ).toBe(3);
    expect(
      calculatePredictionPoints(PredictionBucket.BUCKET_11_PLUS, PredictionBucket.BUCKET_6_10)
    ).toBe(3);
    expect(
      calculatePredictionPoints(PredictionBucket.BUCKET_0_5, PredictionBucket.BUCKET_11_PLUS)
    ).toBe(0);
  });
});

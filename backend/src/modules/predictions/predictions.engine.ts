import { PredictionBucket } from '@prisma/client';

export type BucketLabel = '0-5' | '6-10' | '11+';

export function toPrismaBucket(label: BucketLabel): PredictionBucket {
  if (label === '0-5') return PredictionBucket.BUCKET_0_5;
  if (label === '6-10') return PredictionBucket.BUCKET_6_10;
  return PredictionBucket.BUCKET_11_PLUS;
}

export function toBucketLabel(bucket: PredictionBucket): BucketLabel {
  if (bucket === PredictionBucket.BUCKET_0_5) return '0-5';
  if (bucket === PredictionBucket.BUCKET_6_10) return '6-10';
  return '11+';
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return PredictionBucket.BUCKET_0_5;
  if (runs <= 10) return PredictionBucket.BUCKET_6_10;
  return PredictionBucket.BUCKET_11_PLUS;
}

const BUCKET_ORDER: Record<PredictionBucket, number> = {
  [PredictionBucket.BUCKET_0_5]: 0,
  [PredictionBucket.BUCKET_6_10]: 1,
  [PredictionBucket.BUCKET_11_PLUS]: 2,
};

/**
 * Exact bucket = 10 points, adjacent bucket = 3 points, otherwise = 0 points.
 */
export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket
): number {
  const diff = Math.abs(BUCKET_ORDER[predicted] - BUCKET_ORDER[actual]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

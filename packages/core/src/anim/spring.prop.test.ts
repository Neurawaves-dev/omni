import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkProperty } from '../../test/property.ts';
import { makeSpring, type SpringParams, springFromDuration } from './spring.ts';

const params: fc.Arbitrary<SpringParams> = fc
  .record({
    stiffness: fc.double({ min: 1, max: 1000, noNaN: true }),
    mass: fc.double({ min: 0.1, max: 10, noNaN: true }),
    // Damping ratio from very bouncy to strongly overdamped, including exactly critical.
    zeta: fc.oneof(fc.double({ min: 0.02, max: 4, noNaN: true }), fc.constant(1)),
    velocity: fc.double({ min: -20, max: 20, noNaN: true }),
    precision: fc.constantFrom(1e-2, 1e-3, 1e-4, 1e-5),
  })
  .map(({ stiffness, mass, zeta, velocity, precision }) => ({
    stiffness,
    mass,
    damping: zeta * 2 * Math.sqrt(stiffness * mass),
    velocity,
    precision,
  }));

describe('P6: springs', () => {
  it('start at 0 and settle within precision by their settle time, and stay settled', () => {
    checkProperty(
      fc.property(
        params,
        fc.array(fc.double({ min: 0, max: 50, noNaN: true }), { minLength: 1, maxLength: 8 }),
        (p, extra) => {
          const spring = makeSpring(p);
          expect(spring.progress(0)).toBe(0);
          expect(Number.isFinite(spring.settleTime)).toBe(true);
          for (const dt of [0, ...extra]) {
            const x = spring.progress(spring.settleTime + dt);
            expect(Math.abs(x - 1)).toBeLessThanOrEqual(p.precision as number);
          }
        },
      ),
    );
  });

  it('solve m x" + c x\' + k (x - 1) = 0 with the given initial velocity', () => {
    checkProperty(
      fc.property(params, fc.double({ min: 0.01, max: 3, noNaN: true }), (p, s) => {
        const spring = makeSpring(p);
        const h = 1e-4;
        const x = spring.progress(s);
        const v = (spring.progress(s + h) - spring.progress(s - h)) / (2 * h);
        const a = (spring.progress(s + h) - 2 * x + spring.progress(s - h)) / (h * h);
        const residual = p.mass * a + p.damping * v + p.stiffness * (x - 1);
        const scale = p.stiffness + p.mass * Math.abs(a) + p.damping * Math.abs(v) + 1;
        expect(Math.abs(residual) / scale).toBeLessThan(1e-3);
        const v0 = (spring.progress(h) - spring.progress(0)) / h;
        expect(Math.abs(v0 - (p.velocity ?? 0))).toBeLessThan(
          1e-2 * (1 + Math.abs(p.velocity ?? 0) + p.stiffness / p.mass),
        );
      }),
    );
  });

  it('convert duration and bounce into stiffness and damping', () => {
    checkProperty(
      fc.property(
        fc.double({ min: 0.05, max: 5, noNaN: true }),
        fc.double({ min: -0.9, max: 0.9, noNaN: true }),
        (duration, bounce) => {
          const p = springFromDuration(duration, bounce);
          const spring = makeSpring(p);
          expect(spring.regime).toBe(bounce > 1e-6 ? 'under' : bounce < -1e-6 ? 'over' : spring.regime);
          expect(Number.isFinite(spring.settleTime)).toBe(true);
        },
      ),
    );
  });
});

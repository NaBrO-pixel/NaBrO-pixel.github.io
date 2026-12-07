/**
 * Physical and astronomical constants used throughout ORBIT (SI units). Every module takes its
 * constants from here, so that no value is defined twice.
 */

/** Newtonian gravitational constant (CODATA 2018), m^3 kg^-1 s^-2. */
export const G = 6.6743e-11;

/** Speed of light in vacuum, m/s (exact). */
export const C_LIGHT = 299792458;

/** Stefan–Boltzmann constant (exact since the 2019 SI), W m^-2 K^-4. */
export const SIGMA_SB = 5.670374419e-8;

/** Astronomical unit (IAU 2012, exact), m. */
export const AU = 1.495978707e11;

/** Nominal solar mass, kg (G M☉ = 1.32712440018e20 m³/s² divided by G). */
export const SUN_MASS = 1.989e30;
/** Nominal solar radius (IAU 2015 B3), m. */
export const SUN_RADIUS = 6.957e8;
/** Nominal solar luminosity (IAU 2015 B3), W. */
export const SUN_LUMINOSITY = 3.828e26;
/** Nominal solar effective temperature (IAU 2015 B3), K. */
export const SUN_TEMPERATURE = 5772;

/** Earth mass, kg. */
export const EARTH_MASS = 5.972e24;
/** Earth mean radius, m. */
export const EARTH_RADIUS = 6.371e6;

/** Julian year, s. */
export const YEAR = 31557600;
/** Day, s. */
export const DAY = 86400;

/** Moment-of-inertia factor I/(MR²) of a uniform sphere: every non-black-hole body is modelled as one. */
export const UNIFORM_SPHERE_INERTIA = 0.4;

/** Proton mass (CODATA 2018), kg. */
export const PROTON_MASS = 1.67262192369e-27;
/** Thomson cross-section of the electron (CODATA 2018), m². */
export const THOMSON_CROSS_SECTION = 6.6524587321e-29;
/** Radiative efficiency assumed for accretion onto a black hole (≈ 0.06–0.42 from non-spinning to maximally spinning). */
export const ACCRETION_EFFICIENCY = 0.1;

# ORBIT — 3D Gravitational Universe Simulator

ORBIT is a free, browser-based 3D gravitational sandbox. It opens on an empty universe.
You can place planets, stars and moons at any XYZ coordinate, set their mass, volume and velocity,
then press **PLAY** to watch real N-body gravity (Newton's law with general-relativity corrections, always on),
integrated numerically, move them along their 3D trajectories.

**Live site:** https://nabro-pixel.github.io/ (after the first deployment, see below)

It is made with TypeScript, Three.js (WebGL), Vite and Vitest. It needs no backend, no accounts and no
paid services.

---

## Features

**Physics** (`src/physics`, independent of Three.js)
- Direct-summation Newtonian N-body gravity, aᵢ = G Σⱼ mⱼ(rⱼ − rᵢ) / (|rⱼ − rᵢ|² + ε²)^{3/2}, with
  G = 6.67430 × 10⁻¹¹ m³ kg⁻¹ s⁻². Every body pulls on every other body; there is no fixed central star.
- **Velocity Verlet** integration with a **fixed timestep and accumulator**, so results do not depend on the frame rate.
  Settings → Advanced offers the **4th-order Yoshida** symplectic integrator (three Verlet stages per step: far smaller
  errors at the same Δt), and the substep accuracy η and the maximum number of substeps. All physical constants
  (G, c, σ, AU, M☉, R☉, L☉, M⊕, R⊕, day, year…) live in `src/physics/constants.ts`.
- Configurable timestep Δt and softening length ε. Non-finite values are detected: the bad step is undone and the simulation pauses.
- Collisions default to **Merge**, the realistic mode for planets and stars. When two planets touch, the outcome is
  decided from the impact (see *Collision outcomes* below). Merging bodies become one body once their
  cross-sections overlap by at least **17 %** of the smaller body's cross-sectional area πr² (the lens-shaped overlap
  of the two discs seen side-on, in the plane through both centres, which is the view showing the least overlap; for
  two equal bodies of radius r this is at a centre separation of 1.44r). The merged body
  takes the heavier one's name, type and colour (a black hole always survives), conserving mass, volume, linear momentum and
  the centre of mass, and its gravity is recomputed in the same step. **Bounce** (impulse with configurable
  restitution) is a simplified experimental mode, since planets and stars do not bounce like rigid spheres, and
  **Pass through** an experimental option; saves that do not name a mode get Merge. Collisions use the true physical radii (never the enlarged
  on-screen size) and are **continuous**: the exact moment of first contact along each body's path through the step is
  found, so fast or small bodies cannot pass through each other between steps. Contacts within one step are resolved
  in time order (chains such as A hits B hits C work), a bounce happens at the contact point along the line of centres
  and the bodies continue from there without overlapping, and each contact is handled once.
- **Collision outcomes**: each planetary impact is assessed at the moment of contact (impact speed, impact parameter
  b = sin θ) with published scaling laws from impact simulations: the merging criterion of Kokubo & Genda (2010),
  v_cr/v_esc = 2.43ΓΘ^{5/2} − 0.0408Γ + 1.86Θ^{5/2} + 1.08 (Γ = (M_t − M_p)/M_tot, Θ = 1 − b), and the outcome regimes
  and largest-remnant law of Leinhardt & Stewart (2012): specific impact energy Q_R = ½μV²/M_tot against the
  catastrophic-disruption threshold Q*'_RD (corrected for mass ratio and, through the interacting mass, impact angle),
  M_lr/M_tot = 1 − Q_R/(2Q*'_RD) and a power law beyond 1.8 Q*'_RD. The outcome is one of complete merger (accretion),
  partial accretion, hit-and-run (grazing, b > R_t/(R_t + R_p)), erosion, catastrophic or super-catastrophic disruption,
  with the predicted largest remnant. A Mars-mass body hitting the proto-Earth at the escape speed at 45° (the
  Moon-forming impact) is a merger; the same at 3 v_esc is hit-and-run. Each outcome is **simulated** with the
  prescription Chambers (2013) uses in N-body planet-formation codes:
  - *merger*: the bodies merge once the overlap reaches 17 %. A slow graze that would not get that deep is a
    **graze-and-merge**: the bodies skim past, losing the speed towards each other (perfectly inelastic contact, no
    mass lost), so gravity brings them back for slower contacts until they stay in contact and merge;
  - *hit-and-run*: the smaller body skims past the target, keeping its sliding speed and losing the speed towards it.
    The target keeps its mass; the projectile's remaining mass comes from the reversed impact (the target's limb
    hitting the projectile, LS12) and the rest becomes debris. If it leaves below the escape speed it falls back for a
    second collision;
  - *partial accretion, erosion, catastrophic and super-catastrophic disruption*: the largest remnant gets the mass
    M_lr from the scaling law and the rest becomes debris.
  Debris is N **equal fragments** (at most 32, as many as needed to keep each lighter than the largest remnant, none lighter than 0.5 % of the colliding mass: smaller debris cannot be
  followed and stays with the remnants), ejected evenly spaced in the collision plane at 1.05 times the escape speed
  of the body they come from, so they escape rather than fall straight back. Mass, linear momentum and the centre of
  mass are conserved exactly, fragments and remnants are followed by the gravity solver like any other body (and can
  collide again), and everything is deterministic. Stars and black holes are not assessed with the planetary laws
  (they merge), nor are bodies whose combined size is under ~1 km, which are held together by material strength
  rather than gravity (Benz & Asphaug 1999): they merge at 17 % and pass by if they only graze.
- **Adaptive substepping**: when two bodies come so close that Δt is no longer small compared with their free-fall time
  √(r³/(G(m₁+m₂))) (close encounters, plunges), the step is split into 2, 4, … up to 256 equal substeps so that each is at
  most 3 % of it. Well-resolved systems (all the examples in normal running) use one substep, so they are unchanged.
- **Relativity (always on)**: every run includes the first post-Newtonian (1PN) correction of general relativity,
  a_rel = GM/(c²r³)[(4GM/r − v²)r + 4(r·v)v] for every pair, shared so that total momentum is still conserved. Orbits then
  precess: the tests reproduce Mercury's 43″ per century (42.999″ measured) and ~9° per orbit near a 4-million-solar-mass
  black hole, within 1 % of 6πGM/(c²a(1−e²)). Each body also gets its own clock: v/c, the clock rate
  dτ/dt = √(1 + 2Φ/c² − v²/c²) and the accumulated proper time τ are shown in its properties.
- **Gravitational waves (optional, Settings → Physics)**: adds the 2.5PN radiation-reaction force for every pair, so
  orbits lose energy and spiral in. A circular binary radiates exactly the quadrupole (Peters) power, its separation
  shrinks at the textbook rate, and the quadrupole-order merger time of a 36 + 29 M☉ binary (like GW150914) is
  reproduced within 1 % (tested with relativity switched off in the engine). In the app relativity is on as well: the
  binary is started on its 1PN circular orbit, inspirals and merges after ~3.9 s, when it passes its plunge radius. The *gravitational-wave monitor* (View menu) plots the strain h₊ a detector 100 Mpc away on
  the +Z axis would record (the chirp), with wave frequency, peak strain, radiated power and total energy radiated.
  In the viewport, rings expand at the speed of light from the strongest radiating pair, one per wave period
  (zoom out to see them: the wavelength is many times the orbit). When two black holes merge, the remnant's mass
  and spin come from numerical-relativity fits (36 + 29 M☉ gives ~62 M☉ spinning at χ ≈ 0.68, as GW150914 did), and the
  monitor shows its **ringdown**: the fundamental quasi-normal mode of the spinning (Kerr) remnant (~280 Hz here),
  starting from the inspiral's last amplitude and phase. The chart then keeps the whole chirp–merger–ringdown on screen.
- **Scientific dashboard** (View → Statistics panel): elapsed time, simulation speed, Δt, substeps in the last step
  (with a warning at the cap), integrator, collisions logged; total mass, kinetic/potential/mechanical energy, linear
  momentum, angular momentum (orbital **plus spin**), centre of mass; the energy drift since the last change, the largest
  drift so far, and the angular-momentum drift, with warnings when they grow.
- **Rotation and angular momentum**: every planet, moon and star can spin (rotation period, negative for retrograde,
  and axis tilt/azimuth in the creation and edit forms). The examples use real rotation periods and obliquities
  (Earth 23.93 h, 23.44°; Venus retrograde). Spin angular momentum I·ω with I = 0.4 m r² (uniform sphere) is part of
  the totals, a merger turns the orbital angular momentum of the impact into the spin of the merged body (ω = L/I),
  and fragmentation gives the remnant the angular momentum left over, so the total is conserved exactly in
  every collision outcome except inelastic bounces, which are frictionless (spins unchanged, and the impulse acts along
  the line of centres, so angular momentum is conserved there too). Rotation does not affect gravity (no oblateness).
- **Collision diagnostics** (View menu): every contact with its kind (merge, bounce, fragmentation, graze, capture),
  participants, simulated time (start of step + fraction of the step at first contact), relative velocity, impact
  speed, contact normal and the participants' momentum, kinetic energy and angular momentum before and after. The
  kinetic energy that disappears becomes heat, which is not modelled. Bounce mode now defaults to a low restitution
  e = 0.1 (a bounce keeps e² = 1 % of the normal-impact energy), and bodies left touching after a bounce are treated as a
  resting contact (e = 0, not logged as new collisions), so they cannot gain energy by bouncing on every step.
- **Orbital mechanics** (`OrbitalMechanics.ts`): each body's **primary** is found from the Hill-sphere hierarchy (the Moon
  orbits the Earth, the Earth the Sun). The properties panel shows the osculating orbital elements about it — semi-major
  axis a, eccentricity e, inclination i, longitude of the ascending node Ω, argument of periapsis ω, mean anomaly M (and
  true anomaly ν), periapsis and apoapsis, period, specific orbital energy — with the trajectory class (circular,
  elliptical, parabolic, hyperbolic, radial) and status (captured, escape, unbound flyby, collision course). The
  elements are exact only for an isolated pair: a **two-body accuracy** row gives the perturbation |a − a₂ᵦ|/|a₂ᵦ| from
  the other bodies, and flags the elements as approximate. Bodies can be **created from orbital elements** (a or q, e, i,
  Ω, ω, M) relative to any body, with Kepler, hyperbolic and Barker solvers for every conic.
- **Lagrange points** of a body and its primary (circular restricted three-body problem: collinear points by root
  finding, L4/L5 equilateral) with their stability (Routh criterion), in the panel and as markers in the view.
- **Tidal disruption** (simulated; Settings → Physics, on by default), partial or complete, whatever the collision
  mode. A body passing a heavier one is stripped according to its **penetration factor β = r_t/r_p**, the tidal
  radius r_t = R(M/m)^{1/3} over the periapsis of its two-body orbit, using the mass-loss fits of Guillochon &
  Ramirez-Ruiz (2013, as implemented in MOSFiT) to hydrodynamic simulations: ΔM/M = exp((a₀ + a₁β + a₂β²)/(1 + b₁β +
  b₂β²)). **Stellar structure** sets which fit: γ = 5/3 (fully convective low-mass stars below 0.3 M☉, planets, moons:
  stripping from β = 0.5, complete from β = 0.9) or γ = 4/3 (centrally concentrated stars above 1 M☉: from β = 0.6,
  complete only from β = 1.85), blended linearly in between; losses under 1 % are ignored. The **moment** follows
  Stone, Sari & Loeb (2013): at r_t on the way in if β ≥ 1, at periapsis if β < 1.
  - A **complete disruption** replaces the body by a **debris stream** of 16 equal parcels, slices of the sphere along
    the line to the perturber, each at its slice's centre of mass and moving with the body's velocity plus its
    rotation: the frozen-in approximation (Lacy et al. 1982, Rees 1988). The spread of orbital energies, ±GMR/d², then
    follows from the parcels' depths in the perturber's potential: at a black hole on a parabolic orbit about half the
    debris is bound and returns on long eccentric orbits, half escapes.
  - A **partial disruption** strips two equal caps, the near and far sides (2 × round(8f) parcels for a fraction f),
    and leaves a **surviving core** of the remaining mass at the same mean density, centre and velocity, which keeps
    the leftover spin angular momentum. The core is stripped again on its next passage (once per passage). Its
    structure follows its new mass, so a stripped Sun-like star becomes easier to strip each time.
  - **Flare estimates** in the toast and the collision diagnostics, from the frozen-in energies (Rees 1988, Phinney
    1989): the return time of the most bound debris t_min = 2πGM/(−2ε_min)^{3/2} (≈ 41 days for the Sun at a 10⁶ M☉
    hole), the peak fallback rate fM|ε_min|/(3ΔE t_min) for a flat distribution of mass in energy, falling as t^{−5/3}
    afterwards, and its ratio to the Eddington rate 4πGMm_p/(ησ_T c) with η = 0.1. The bound fraction uses the 1PN
    energy with relativity.
  - Parcels of one stream are followed ballistically — they neither attract nor collide with each other or with
    their core, and are not disrupted again — but interact normally with everything else. Mass, momentum, centre of
    mass and angular momentum (orbital + spin) are conserved exactly. Not disrupted: black holes and wormholes;
    bodies under 1 km (held by material strength); a body for which r_t lies inside a black hole's horizon (swallowed
    whole, as Sun-like stars are by holes above ~10⁸ M☉); a body that would hit the perturber before reaching r_t;
    and a body diving straight in that reaches the surface within its own dynamical time √(R³/Gm), too soon to come
    apart (it hits intact). The Properties panel predicts the outcome of the current orbit (β, safe / partial ~f /
    complete / collision course). File → Examples → *Tidal disruption event* (complete, β = 2) and *Repeating partial
    tidal disruption* (β ≈ 1.3 on a 1.5-day orbit: stripped twice, destroyed on the third pass), both at a 10⁵ M☉ hole.
- **Tides (estimates)**: Roche limits (fluid 2.44 R(ρ_p/ρ_s)^{1/3}, rigid R(2ρ_p/ρ_s)^{1/3}), the tidal acceleration
  2GMR/d³ across the body, the equilibrium tidal bulge h₂(M/m)R⁴/d³ and the tidal-locking time (Gladman et al. 1996,
  with assumed Q = 100, k₂ = 0.3). These are labelled estimates: apart from disruption, bodies are rigid point
  masses for the motion (no tidal deformation, dissipation or despinning).
- **Radiation**: a star's luminosity from the main-sequence mass–luminosity relation (L ∝ M⁴ near 1 M☉), its effective
  temperature from Stefan–Boltzmann, the starlight flux every body receives (inverse square, summed over stars) and its
  black-body equilibrium temperature from its Bond albedo (Earth: 1361 W/m², 254.6 K).
- **Trajectory prediction** (View → Predicted trajectories): dashed future paths computed by a **separate copy** of the
  simulation (the main simulation is never touched) with the same physics, timestep, integrator and collisions, over a
  configurable duration and number of points (Settings → Advanced). It is worked on a few milliseconds per frame,
  restarts whenever bodies or settings change, and every 3 s while running. Past paths are the solid trails. If the
  requested duration would need more than 200 000 steps, the prediction uses a longer step. In chaotic systems a
  prediction is only valid until the first small difference grows.

**Bodies**
- **+ CREATE BODY** panel with name, type (Planet/Star/Moon/Black Hole/Wormhole/Custom), colour, X/Y/Z position (m), mass (kg),
  volume (m³) and initial velocity (m/s). Density = m/V and radius = (3V/4π)^{1/3} update live.
  Inputs accept scientific notation (`5.972e24`, `1.5×10^11`) and are validated.
- **Interactive placement**: choose the XY, XZ or YZ plane (at any offset), click in the viewport, see a
  preview with coordinates and guide lines, adjust the numbers, then confirm.
- **Black holes**: choose the *Black Hole* type or a preset (10 M☉ stellar, 4×10⁶ M☉ supermassive). The size is the
  event horizon r = 2GM/c², set by the mass (the volume field is locked and follows the mass, also when editing).
  Anything that reaches the horizon (or passes its relativistic plunge radius, see below) is swallowed in every collision mode: mass and momentum are conserved and the
  horizon grows. Because horizons are tiny, capture uses the closest approach during each step, so fast bodies
  cannot skip past it. Black holes are drawn as a black core with an accretion disc and photon ring.
- **Spinning (Kerr) black holes**: a black hole can be given a spin χ = cJ/(GM²) between 0 and 0.998 and an axis (tilt and
  azimuth) when creating or editing it. The horizon becomes r₊ = (GM/c²)(1 + √(1 − χ²)), and the properties panel shows the
  ergosphere, the prograde ISCO (Bardeen–Press–Teukolsky) and its accretion efficiency, the horizon angular velocity, the
  irreducible mass and extractable rotational energy, the Kerr ringdown mode and the Hawking temperature. Spin
  enters the motion through the 1.5PN spin–orbit acceleration (Kidder 1995), which drags orbits round the spin
  axis (Lense–Thirring: nodes advance at 2GJ/(c²a³(1−e²)^{3/2})), and spins precess (geodetic/spin–orbit precession about
  the total angular momentum, magnitude kept exactly). Mergers of two black holes give a remnant whose spin and radiated
  energy come from numerical-relativity fits (Barausse–Rezzolla 2009, Barausse–Morozova–Rezzolla 2012): two equal,
  non-spinning holes give χ ≈ 0.69 and radiate ≈ 4.8% of their mass, as for GW150914; other mergers conserve angular
  momentum into the spin. The ergosphere (oblate wireframe) and spin axis are drawn, and the disc lies in the equator
  at the ISCO.
- **Relativistic plunge**: post-Newtonian equations cannot follow the final plunge, so a pair involving a black hole
  merges once it passes its point of no return. The relative orbit is mapped to a test particle in the Schwarzschild
  geometry of the total mass (as in the effective-one-body approach): with ℓ = |r × v|/(GM/c), anything moving inward
  inside the top of the effective-potential barrier, r = (ℓ²/2)(1 − √(1 − 12/ℓ²)) GM/c² (between the photon sphere at 3
  and the ISCO at 6), falls in; with ℓ² < 12 there is no barrier and the limit is the ISCO. So a body arriving from far
  away with ℓ < 4 is captured even though Newtonian gravity would let it swing past.
- **Light bending around black holes** (View menu, on by default): the view is gravitationally lensed. Light
  follows exact Schwarzschild null geodesics, d²u/dφ² + u = 3u² (u = GM/(c²r)): rays passing closer than the critical
  impact parameter 3√3 GM/c² fall in, so every black hole casts a black **shadow** 2.6 times the size of its horizon,
  edged by the photon sphere at 3GM/c²; rays passing further out are turned towards the hole by the exact deflection
  angle α(b) (an elliptic integral, computed by quadrature and tabulated for the GPU), which tends to 4GM/(c²b) far
  away (1.75″ for light grazing the Sun) and grows without bound near the shadow edge, where light loops round the
  hole. Each pixel's view ray is bent where it passes the hole and followed to what it reaches, using the depth
  buffer, so background stars and bodies behind a black hole are seen distorted, stretched into arcs and, when aligned,
  into Einstein rings. Faint background stars (View → Background stars) make this visible. View → Light rays around
  black holes draws a fan of exact light paths past each hole: captured rays (red), rays winding round the photon
  sphere, and gently bent ones. The properties panel shows the photon sphere and shadow radius.
- **Wormholes** (speculative): choosing *Wormhole* creates two linked mouths (the second at an "Exit mouth position").
  A body whose centre passes through either throat comes out of the other mouth with the same velocity relative to the
  mouth, travelling in the same direction. Mouths have mass and move under gravity, never collide with anything, are
  joined on screen by a dashed line, and are deleted together. "Go to …" in a mouth's properties jumps to the other one.
- Orbit helper: computes the circular-orbit velocity around any existing body.
- **Speed |v| control** in the creation and edit forms: type a speed in m/s or use ×0.5 / ×0.9 / ×1.1 / ×2 / Stop; the velocity is rescaled and keeps its direction.
- Select, rename, recolour, edit mass/volume/position/velocity (the simulation pauses for edits; resetting the
  trajectory and updating the initial conditions are both optional), duplicate, delete, focus and follow.
- Initial position and velocity are stored separately from the current state. **RESET** restores the original configuration, including bodies that merged.

**Visualisation**
- Empty dark universe on start, with an adaptive power-of-ten grid on the XY plane, X/Y/Z axes and a
  corner orientation gizmo. The grid and axes can be toggled separately.
- OrbitControls camera with full rotation, pan and zoom on mouse and touch. Double-click or double-tap a body
  to focus on it and follow it. Reset, Top, Front and Side views, plus a perspective/orthographic toggle.
- **Go to body**: a ◀ / list / ▶ navigator under the camera buttons ("1. Sun", "2. Earth", …) flies the camera close to the chosen
  body (it fills about a fifth of the screen) and follows it, so zooming then centres on it. Keys `1`–`9` go to body N, `[` / `]` go to the previous / next body.
- **Zoom**: − / + buttons (and `-` / `+` keys) zoom smoothly by a fixed step. Wheel/pinch sensitivity is adjustable under
  Settings → Camera; on touch screens it defaults to a gentler 0.45 (a pinch that doubles the finger gap zooms about 1.4×).
- Per-body 3D trajectories in ring buffers. You can hide them per body, clear them, and set the maximum length.
- **Selected body's orbit** (View menu): its osculating conic about its primary, the orbital plane (faint disc),
  periapsis (Pe) and apoapsis (Ap) markers, and optionally its Lagrange points L1–L5.
- **Gravitational potential** (View menu): a grid around the view centre whose depth shows Φ = −Σ Gm/r on a
  logarithmic scale; hover to read Φ in J/kg. This is a visualisation of a scalar field, not curved space: the depth
  axis has no physical length.
- **Realistic lighting** (View menu, on by default): planets and moons are lit by the actual stars from their true
  directions, with brightness from the received flux on a logarithmic exposure (inverse-square falloff), **eclipses and
  shadows** computed exactly for spheres (the fraction of each star's disc hidden by every other body: umbra,
  penumbra and annular eclipses), a limb glow for planets with atmospheres (a visual approximation, not radiative
  transfer) and a procedural surface texture (decorative) that turns with the body's rotation and axial tilt. Without
  stars, a headlight is used.
- Velocity, acceleration and gravitational-force arrows. Directions are the true directions and lengths are
  proportional to the magnitudes; the display scale is shown in a legend. Object labels can be toggled.
- A logarithmic depth buffer and origin-relative trajectory buffers keep rendering correct from metres up to
  astronomical distances. Tiny bodies are drawn at a minimum on-screen size (display only).

**Saving**
- Autosave to `localStorage`, with a recovery offer on the next visit. Named saves in the browser. JSON export and import
  with strict validation: imported files are only parsed as data, never executed.
- Examples: Sun–Earth–Moon, inner solar system, binary star with planet, figure-eight three-body orbit,
  inclined orbits, a black hole with stars (one of them is swallowed), a tidal disruption event, a repeating partial tidal disruption, a relativistic rosette orbit around a
  supermassive black hole, frame dragging by a spinning black hole (χ = 0.95, with three white dwarfs — Sun-like stars would be torn apart that close — on an inclined, a retrograde and an
  equatorial orbit), a binary black hole merger driven by gravitational waves, a wormhole between Earth's and a Mars-like orbit, and a 100-body disc.

**Interface**
- Top bar (File / View / Settings / Help), a collapsible bodies list with search, a properties panel, a statistics
  panel, and a bottom toolbar with PLAY / PAUSE / STEP / RESET / CLEAR, speed (0.1×–10× or custom), elapsed time, Δt and body count.
- Responsive layout for phones, tablets and Chromebooks, with a reduced-quality option for weaker devices. On phones,
  selecting a body shows a small bar with **Go to / Edit / Details**, so its properties can be edited without opening the panels first. After Apply or Cancel the panel closes and you are back at the
  view; every panel on a phone also has a **Close** button at the top that stays visible while scrolling.
- Keyboard: `Space` play/pause, `.` step, `R` reset, `N` new body, `F` focus, `1`–`9` go to body, `[` `]` previous/next body,
  `+` `-` zoom, `Delete` delete, `Esc` cancel.

## Running locally

Requires Node.js 20.19+ (22 recommended).

```bash
npm install
```

```bash
npm run dev
```

Open the URL Vite prints (normally http://localhost:5173/).

```bash
npm run build      # type-check + production build into dist/
```

```bash
npm run preview    # serve the production build locally
```

```bash
npm run test       # Vitest physics/unit tests
```

## Tests

`npm run test` runs the automated tests in `tests/`:

| File | Covers |
|---|---|
| `GravityEngine.test.ts` | G, a = Gm/r², 3D components, Newton's third law, softening, coincident bodies |
| `Integrator.test.ts` | Verlet stages, two-body attraction (TEST 3), circular (TEST 4), elliptical (TEST 5) and inclined (TEST 6) orbits, three-body (TEST 7), conservation (TEST 11), time reversibility, frame-rate independence, STEP, pause/resume (TEST 8), reset (TEST 9), instability handling |
| `CollisionSystem.test.ts` | Pass-through, merge, bounce, restitution, no repeated processing, in-simulation merge and bounce (TEST 13) |
| `Fragmentation.test.ts` | Partial accretion, hit-and-run, erosion, catastrophic and super-catastrophic disruption: mass, momentum and centre of mass conserved exactly, fragment count and minimum mass, largest remnant from the scaling law, no overlapping debris; hit-and-run survivors separating; ejection at 1.05 v_esc; determinism; small bodies merge; debris under gravity in a full simulation |
| `CollisionOutcomes.test.ts` | 17 % overlap rule (lens area, merge separation, touching-but-not-merging head-on, slow grazes just above and below the threshold, small body into a big one, 2000 km/s without tunnelling); graze-and-merge under gravity; merge by default (settings, engine, saves without a mode); similar planets, small planet into a giant, two stars, a 2000 km/s collision crossing 15 diameters per step (super-catastrophic disruption into debris), an off-centre impact (hit-and-run, both survive), a three-body merger sequence: mass, volume, momentum and centre of mass conserved, originals removed, gravity recomputed at once, deterministic; Kokubo–Genda merging speed, LS12 disruption threshold and largest remnant, the Moon-forming impact, regime sequence with impact speed and angle |
| `ContinuousCollision.test.ts` | Bodies crossing within one step (merge, bounce, pass), exact off-axis 3D elastic bounce with no overlap, misses vs hits in every direction, 3000 km/s and 1 mm/s collisions, Newton's cradle and double merge within one step, single bounce event, momentum with gravity, black-hole capture in every mode, physical (not on-screen) radius, determinism, close-flyby energy with and without substepping, one substep for normal systems, render interpolation |
| `Statistics.test.ts` | Energies, momentum, angular momentum, centre of mass, softened potential |
| `BodyFactory.test.ts` | Scientific-notation parsing, density/radius, body at (1e8, 0, 0) (TEST 2), validation |
| `BlackHole.test.ts` | Horizon radius 2GM/c², volume following mass, capture in every mode with conserved mass/momentum, swept capture, example run, save/load |
| `Relativity.test.ts` | Mercury's 43″/century and strong-field precession vs 6πGM/(c²p), momentum conservation, exact Newtonian results with relativity off in the engine, clock rates (special and gravitational), proper time, rosette example |
| `Spin.test.ts` | Kerr horizon, ergosphere, ISCO, Ω_H, irreducible mass, Hawking temperature, Kerr ringdown, merger fits (equal mass, GW150914, aligned vs anti-aligned, symmetry), angular momentum into spin, Lense–Thirring node and periapsis rates, momentum conservation, spin precession about J, save/load and validation, frame-dragging example |
| `Plunge.test.ts` | Relativity on by default, forced on for old saves and in every example; plunge radius vs the Schwarzschild effective potential (ISCO, marginally bound orbit, photon sphere); capture below ℓ = 4 that Newtonian gravity would miss; a flyby above it survives |
| `LightBending.test.ts` | Shadow 3√3 GM/c², turning point, weak-field 4GM/(c²b) and the Sun's 1.75″, next-order term, strong-field log divergence (Bozza), traced geodesics vs the exact deflection and capture at b_c, photon-sphere loop, Einstein ring, the shader table |
| `GravitationalWaves.test.ts` | Peters power, da/dt, merger time vs (5/256)c⁵a⁴/(G³m₁m₂M), energy balance, momentum conservation, strain amplitude and phase, remnant mass, ringdown mode (frequency, damping, continuity), off by default, save/load, merger example |
| `Wormhole.test.ts` | Transport with relative velocity kept, swept detection, no collisions, unlinked mouths inert, save/load and broken links, RESET, example jump from 1 AU to ~1.6 AU |
| `Verification.test.ts` | The ten mandatory checks: (A) a circular orbit stays circular for 10 years; (B) an ellipse reaches a(1 − e), a(1 + e) with the Kepler period; (C) three bodies attract pairwise; (D) momentum conserved through close encounters; (E) bounded energy error for Verlet, much smaller for Yoshida; (F) collisions never create energy: merge dissipates, bounce at e = 0.1 loses energy each time and resting contact gains none; (G) 3000 km/s impacts of 1 km bodies cannot tunnel; (H) merge conserves mass, momentum, volume and angular momentum into spin; (I) a binary orbits its fixed barycentre; (J) SI constants and accelerations |
| `OrbitalMechanics.test.ts` | Elements ↔ state round trips for every conic, vis-viva, Kepler's equation, classification (circular, elliptical, parabolic, hyperbolic, captured, escape, flyby, collision course), Hill primaries, Lagrange points (Sun–Earth, Earth–Moon, force balance, Routh stability), Roche limits and tides, prediction that never changes the simulation and reproduces it exactly |
| `AngularMomentum.test.ts` | Orbital + spin angular momentum conserved exactly through fragmentation and black-hole capture, rotation phase, Yoshida 4th-order convergence |
| `TidalDisruption.test.ts` | Tidal radius vs the rigid Roche limit; the GR13 fits (zero below β_min, complete from β_full, nearly continuous, monotonic, reference values); stellar-structure blend; slice centroids; who is not disrupted (distant, under 1 km, lighter perturber, inside a 10⁹ M☉ horizon, diving straight in); a Sun-like star at a 10⁶ M☉ hole at β = 2: complete at r_t, 16 equal parcels on the line to the hole, mass/momentum/angular momentum exact, energy continuous up to the tidal term, energy spread ±GMR/d², half bound, flare estimates (t_min ≈ 41 d, ~3 M☉/yr, ~130 × Eddington); ballistic stream; spinning star; switch off; save/load; the Moon at β = 0.75: partial at periapsis, surviving core (mass, density, flag, conservation), stripped again on the next orbit only; a Moon at β = 1.05 hits the Earth first; an icy moon torn apart completely; remnant save/load; `disrupt()` alone; both examples |
| `SaveManager.test.ts` | Save/load round trip of all properties and settings (TEST 10), localStorage slots, rejecting malformed or malicious files |

Manual checks in the browser:
1. **Empty universe**: open the site. No bodies are shown, only the grid, axes and gizmo.
2. **Body creation**: CREATE BODY with X = `100000000`. The properties panel shows position 1 × 10⁸, 0, 0.
3. **Orbits**: File → Examples → *Sun, Earth and Moon* or *Inclined orbits*, then PLAY. Use Side view to see orbits leave the XY plane.
4. **Conservation**: View → Statistics panel. ΔE/|E₀| and |Δp|/Σm|v| stay tiny while running.
5. **Collisions**: Settings → Collision mode, then send two bodies at each other.
6. **Mobile**: open the site on Android Chrome. Drag with one finger to rotate, pinch or two-finger drag to zoom and pan, double-tap a body to focus.
   Use the "Go to body" list to jump to body 1, 2, …, and the selection bar's **Edit** to change a body's properties.

## Deploying to GitHub Pages

The workflow `.github/workflows/deploy.yml` runs on every push to `main` (and can be started manually). It installs
dependencies with `npm ci`, runs the tests, builds the production app and deploys `dist/` to GitHub Pages.

Turn it on once:
1. On GitHub, open the repository → **Settings** → **Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push or merge to `main` (or run the workflow from the **Actions** tab).
4. When the *Deploy ORBIT to GitHub Pages* run finishes, the site is live at the URL it shows.

The Vite base path is set automatically. A repository named `<user>.github.io` (like this one) is served from
`/`, so the site is at **https://nabro-pixel.github.io/**. Any other repository name is served from
`/<repository>/`, e.g. `https://<user>.github.io/<repository>/`. To build for a subpath by hand:
`BASE_PATH=/my-repo/ npm run build`.

## Project structure

```
src/
  main.ts                 entry point (WebGL check, starts App)
  App.ts                  wires simulation, rendering, UI and storage; frame loop
  settings.ts             settings model and defaults
  physics/                constants (all physical constants), GravityEngine, Integrator (Verlet, Yoshida),
                          Simulation (fixed-timestep driver, adaptive substeps), CollisionSystem (continuous
                          detection, merge/bounce/fragmentation, diagnostics), CollisionOutcomes, Fragmentation,
                          Statistics, BodyProperties (ρ, g, v_esc, I, luminosity, temperatures),
                          OrbitalMechanics (elements, classification, primaries, Lagrange points), Tidal,
                          TidalDisruption (β mass-loss fits, partial/complete, frozen-in debris, flare estimates),
                          TrajectoryPredictor, Analysis (per-body summary for the UI), Relativity, Spin,
                          GravitationalWaves, LightBending, vector
  objects/                CelestialBody (data model), BodyFactory (validation, parsing, presets)
  rendering/              SceneManager, CameraController, BodyRenderer, PlanetMaterial (stars, eclipses,
                          rotation), TrajectoryRenderer, OrbitOverlay (predictions, orbit, Pe/Ap, Lagrange,
                          potential surface), VectorRenderer, PlacementController, AdaptiveGrid, OrientationGizmo
  ui/                     TopBar, Toolbar, ObjectPanel, PropertiesPanel, CreationPanel,
                          StatisticsPanel, CollisionLogPanel, dialogs, Modal, fields, format, dom
  storage/                SaveManager (localStorage + JSON, validation), serialize, examples
  styles/main.css
tests/                    Vitest unit tests
.github/workflows/deploy.yml
```

## Design notes and limitations

- **Units and frame**: SI units throughout. Z is "up" on screen, so the XY plane is horizontal.
- **Speed**: "1×" means a configurable amount of simulated time per real second (default 1 day/s, under Settings → Time).
  Speed multiplies that rate. It never changes Δt, G or any physical property.
- **CPU limit**: physics runs on the main thread inside a time budget per frame. In Node, one step of the 100-body example takes about
  0.14 ms, so roughly 6,000 steps per second fit. If a speed asks for more steps than fit, simulated time advances slower than requested (a
  "CPU-limited" badge appears) instead of taking larger, less accurate steps. A Web Worker was not needed for the
  ~100-body target, so `workers/PhysicsWorker.ts` from the original plan was left out.
- **Accuracy**: direct O(N²) summation, so it becomes slow for many hundreds of bodies (no Barnes–Hut). Velocity Verlet with a
  fixed Δt needs Δt to be small compared with the fastest orbit. The statistics panel warns when Δt looks too large.
- **Collisions** take each body's path through a (sub)step as a straight line from its previous to its new
  position; along a strongly curved path this chord is an approximation (substepping keeps the steps short during
  close encounters). After a bounce a body moves on in a straight line for the rest of that step, without gravity.
  A body goes through at most one wormhole mouth per step. Bodies left resting in contact by inelastic bounces are
  kept apart but do not model friction or rolling.
- **The 17 % merge threshold** is a fixed geometric rule, not a physical model: it sets only *when* bodies whose
  impact is a merger become one; two bodies already overlapping by 17 % or more merge immediately.
- **Fragmentation** follows Chambers (2013): fragments have equal masses (at most 32 per collision) and leave at one speed, evenly spaced in
  the collision plane, whereas real debris has a distribution of sizes and speeds; the debris is resolved at the
  moment of contact (a real impact takes hours); fragments take the mean density of the colliding bodies, so the
  total volume is not conserved exactly in a fragmenting collision (mass is); energy is not tracked (the ejection
  speed is fixed, not taken from the impact energy); and debris lighter than 0.5 % of the colliding mass stays
  with the remnants. Hit-and-run and grazing contacts are resolved as a slide with the normal speed removed. The
  scaling laws were fitted to
  rocky and icy bodies (c* = 1.9, μ̄ = 0.36, bulk density ρ₁ = 1000 kg/m³) and carry their own uncertainty (the
  fits scatter by tens of per cent). The merged body and the remnant of a fragmentation take the impact's angular
  momentum as spin, which can exceed the break-up rate (shown in the properties panel) for grazing mergers: a real body
  would shed mass or form a disc.
- **Not implemented**: reverse simulation (a symplectic integrator can run backwards, but collisions, merges,
  fragmentation and radiation reaction are irreversible, so a reversed run would not retrace the past; trails show the
  past instead); Barnes–Hut or GPU gravity (direct summation is exact and fast enough for the ~100-body target);
  tidal deformation, dissipation and heating (estimates only; disruption is simulated); oblateness (J₂) from rotation;
  friction between touching bodies; atmospheric scattering beyond the limb glow; shadows on non-spherical shapes.
- **Orbital elements** are osculating two-body elements relative to the primary: in multi-body systems they change
  with time, and the "two-body accuracy" row shows by how much. Parabolic means e within 0.001 of 1; circular means
  e < 0.005. Lagrange points assume circular orbits and that the pair dominates.
- **Realistic lighting** is display only. Brightness is compressed logarithmically so outer planets stay visible;
  eclipses use at most 4 stars and the 6 nearest other bodies as occluders; light falls off with the inverse square of
  distance but there is no light-travel time.
- **Adaptive substepping** changes the step size during an encounter, which gives up Velocity Verlet's exact time
  symmetry for that step: energy errors there are small (≈ 10⁻⁵ of the encounter energy at η = 3 %) but no longer
  strictly bounded. Substeps are capped at 256 per step, so a near-collision of point masses (zero softening) can still
  be under-resolved; use softening or merge mode for such cases.
- **Trajectories** are in the inertial frame (a followed body's trail is not drawn relative to it). Points are stored
  when the direction of motion has turned by 0.5°, and at least every 100 steps.
- **Relativity** in the motion is 1PN plus the 1.5PN spin–orbit term: no spin–spin (2PN) or higher terms
  (gravitational waves are a separate option), and
  the per-pair terms omit corrections of order m₁m₂/(m₁+m₂)². It is accurate while v ≪ c and r ≫ GM/c²; very close
  to a black hole (where speeds approach c) it is only qualitative. The velocity-dependent force is integrated with a
  predicted velocity, so that step is no longer exactly symplectic. It is always on in the app (the engine can still
  run without it, which the tests use for exact Newtonian checks), so Newtonian energy is not exactly conserved.
- **Gravitational waves** use the leading-order (2.5PN) radiation reaction and quadrupole strain only. The merger is
  the moment a pair passes its plunge radius (a test-particle Schwarzschild estimate of the total mass: spin and the
  mass ratio do not move it), and the plunge itself is skipped. The remnant's mass and spin come from numerical-relativity fits
  rather than from the simulated inspiral, the ringdown is a fitted Kerr fundamental mode that only appears in the strain
  chart, and the remnant gets no recoil kick. The strain is computed for one observer on the
  +Z axis, and the radiation is not delayed by the travel time to the observer. Off by default.
- **Wormholes** are not established physics: general relativity has wormhole solutions, but none is known to exist or
  to be traversable. The jump is a game mechanic: it conserves neither momentum nor energy, and a body's trail
  restarts at the exit.
- **Black holes** use the same gravity as everything else (Newtonian plus 1PN, and radiation reaction when that is on).
  A star that reaches the horizon or passes the plunge radius before its tidal radius is swallowed whole.
- **Tidal disruption** is applied at one instant per passage: the mass the fits give is removed at once, not
  peeled off gradually, and the stripped caps are placed at the body's surface rather than flowing through the
  Lagrange points. The fits are for polytropes of fixed structure and no spin (a rotating body is not easier to
  disrupt here); real stars of a given mass differ with age (Ryu et al. 2020), and a stripped core is out of
  equilibrium — it is given the mean density of the original body and the structure of a star of its new mass, and
  the panel's main-sequence luminosity for it is only a rough guess. No Roche-lobe overflow in close binaries. The
  debris has no self-gravity, pressure or viscosity (no clumping into new bodies, no stream–stream collisions, no
  circularisation into an accretion disc), and the flare is an estimate printed in the toast, not simulated.
  Replacing a sphere by a line of parcels changes the potential energy by the small tidal term −GM Σ m d²/r³ (≈ 10⁻⁵
  of the orbital energy for a star at a black hole). Near very massive black
  holes, where the star moves faster than ~0.1 c, the 1PN motion and the bound fraction are only approximate.
  The disc and photon ring are decoration only, and are drawn unlensed.
- **Light bending** is a rendering effect: it bends what you see, not the motion of bodies (light has no effect on
  them). It uses the non-spinning (Schwarzschild) geometry, so a spinning hole's shadow is not flattened on one side;
  each pixel is bent by the black hole that deflects it most (no multiple lensing); the bend is applied where the ray
  passes the hole (exact for distant sources, approximate for things only a few GM/c² behind it); light deflected by
  more than ~90°, or that would come from off screen, shows the empty background. Visual aids (grid, axes,
  trajectories, vectors, glows) are not lensed. Lensing runs only while a shadow is at least half a pixel across.
- **Spin** affects motion only through the leading spin–orbit term: frame dragging is
  accurate far from the hole (the next-order correction is ~8% at 100 GM/c², ~2% at 400 GM/c²) and qualitative close
  in. Spin precession comes from spin–orbit coupling only. Stars and planets spin (for angular momentum and display) but
  their spin does not affect gravity (no spin–orbit term for them). The spin is not restored
  by the instability rollback.
- **Merging** gives the new body the name and colour of the heavier body, and the trails of the original bodies are removed.
- Bodies added at t > 0 use their state at creation as their initial condition for RESET.

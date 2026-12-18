import { t } from "./i18n";
import { alphaRegions } from "./hit-regions";
import { createBeeArt, articulatedMouth, STINGER_TIP } from "./bee-art";
import "./brand.js";
// Reference-image mascot: original pixels on an articulated transparent rig.
export const IDLE_DELAY = 60_000;
export const SCENES = [
  { name: t("机甲除虫"), duration: 16_000 },
  { name: t("低功耗休眠"), duration: 14_000 },
  { name: t("机械花蕊 · Token 充能"), duration: 16_000 },
  { name: t("蜂针击碎屏幕"), duration: 5_200 },
];
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;
const BLUE = "#2563eb",
  INK = "#15243a",
  LIGHT = "#b7d8ff";

export const CRACK_RADIUS = 92;
export function flightPose(now) {
  return {
    x: Math.sin(now * 0.00085) * 2.2,
    y: Math.sin(now * 0.0034) * 2.7 + Math.sin(now * 0.0012) * 1.2,
    scale: 1,
    rotation: Math.sin(now * 0.0017) * 0.018,
    sleep: 0,
    energy: 0,
    sting: 0,
    alpha: 1,
  };
}
const blendPose = (a, b, t): ReturnType<typeof flightPose> =>
  Object.fromEntries(
    Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]),
  ) as ReturnType<typeof flightPose>;
// One bee follows one continuous path. Scene props never draw a second bee.
export function scenePose(index, t, now, origin = flightPose(now - t)) {
  const neutral = flightPose(now),
    u = t / 1000,
    duration = SCENES[index].duration;
  if (t <= 0) return { ...origin };
  if (t >= duration) return neutral;
  let target = { ...neutral },
    entry = 2000,
    exitStart = duration - 2500;
  if (index === 0) {
    target = {
      ...neutral,
      x: -12,
      y: 4,
      scale: 0.23,
      alpha: 1 - ease(clamp((t - 2200) / 900)),
    };
    entry = 2400;
    exitStart = 13000;
    if (t >= exitStart)
      target = { ...target, alpha: ease(clamp((t - exitStart) / 650)) };
  } else if (index === 1) {
    target = { ...neutral, y: 14, sleep: ease(clamp((t - 1200) / 900)) };
    exitStart = 11500;
  } else if (index === 2) {
    target = {
      ...neutral,
      x: -4 - mouthPoint({ ...neutral, x: 0, y: 0, scale: 0.83 }, 1).x,
      y: 31 - mouthPoint({ ...neutral, x: 0, y: 0, scale: 0.83 }, 1).y,
      scale: 0.83,
      energy: u > 9 && u < 14 ? Math.sin(clamp((u - 9) / 5) * Math.PI) : 0,
    };
    exitStart = 12000;
  } else {
    entry = 520;
    exitStart = 2400;
    const turn = ease(clamp(t / 700)),
      windup = ease(clamp((t - 520) / 320)),
      punch = ease(clamp((t - 900) / 150)),
      recover = ease(clamp((t - 1230) / 1100)),
      shake =
        t > 1050
          ? Math.sin((t - 1050) * 0.09) * Math.exp(-(t - 1050) / 110) * 5
          : 0;
    target = {
      ...neutral,
      x: -33 * windup + 33 * punch * (1 - recover) + shake,
      y: 6 * windup - 14 * punch * (1 - recover),
      scale: 1 + 0.06 * turn + 0.14 * punch * (1 - recover),
      rotation: Math.PI * 0.86 * turn * (1 - recover),
      sting: turn * (1 - recover),
    };
  }
  let pose = blendPose(origin, target, ease(clamp(t / entry)));
  if (t >= exitStart)
    pose = blendPose(
      pose,
      neutral,
      ease(clamp((t - exitStart) / (duration - exitStart))),
    );
  return pose;
}

// Shared kinematics: rendering and collision effects use the same contact points.
export function combatPose(t) {
  const u = t / 1000,
    phase = ((((u - 3) % 2.4) + 2.4) % 2.4) / 2.4;
  const target = {
    x: 174 + Math.sin(u * 1.7) * 8,
    y: -52 + Math.sin(u * 2.1) * 24,
  };
  const pivot = { x: 46, y: -5 },
    dx = target.x - pivot.x,
    dy = target.y - pivot.y;
  const angle = Math.atan2(dy, dx) - Math.asin(23 / Math.hypot(dx, dy));
  const muzzle = {
    x: pivot.x + 83 * Math.cos(angle) - 23 * Math.sin(angle),
    y: pivot.y + 83 * Math.sin(angle) + 23 * Math.cos(angle),
  };
  const wrist = { x: -77, y: 7 },
    contactAngle = 2.65,
    bladeTarget = {
      x: wrist.x + 80 * Math.cos(contactAngle),
      y: wrist.y + 80 * Math.sin(contactAngle),
    };
  const bladePhase = ((((u - 3) % 2.7) + 2.7) % 2.7) / 2.7;
  let bladeAngle;
  if (bladePhase < 0.3) bladeAngle = contactAngle - 1.2;
  else if (bladePhase < 0.52)
    bladeAngle = mix(
      contactAngle - 1.2,
      contactAngle,
      ease((bladePhase - 0.3) / 0.22),
    );
  else if (bladePhase < 0.65)
    bladeAngle = mix(
      contactAngle,
      contactAngle + 0.65,
      ease((bladePhase - 0.52) / 0.13),
    );
  else
    bladeAngle = mix(
      contactAngle + 0.65,
      contactAngle - 1.2,
      ease(clamp((bladePhase - 0.65) / 0.3)),
    );
  return {
    target,
    pivot,
    angle,
    muzzle,
    phase,
    firing: u > 3 && u < 12 && phase > 0.1 && phase < 0.68,
    alive: phase < 0.7,
    wrist,
    bladeAngle,
    bladeTarget,
    bladePhase,
    bladeAlive: bladePhase < 0.52,
    bladeTip: {
      x: wrist.x + 80 * Math.cos(bladeAngle),
      y: wrist.y + 80 * Math.sin(bladeAngle),
    },
  };
}
export function mouthPoint(pose, feeding = 1) {
  const tip = articulatedMouth(feeding);
  return {
    x:
      pose.x +
      pose.scale *
        (tip.x * Math.cos(pose.rotation) - tip.y * Math.sin(pose.rotation)),
    y:
      pose.y +
      pose.scale *
        (tip.x * Math.sin(pose.rotation) + tip.y * Math.cos(pose.rotation)),
  };
}
export function mountMascot(
  canvas,
  menu,
  send: (action: string, data?: any) => unknown = () => {},
) {
  const ctx = canvas.getContext("2d", { alpha: true });
  const artwork = createBeeArt();
  const logo = new Image();
  logo.src = "logo.svg";
  let width = 520,
    height = 420,
    dpr = 1,
    frame = 0,
    last = 0,
    destroyed = false;
  let direction = "left",
    nativeDrag = false,
    globalCursor = false;
  let enabled = true,
    visible = true,
    scene = -1,
    sceneStart = 0,
    nextIdle = performance.now() + IDLE_DELAY,
    lastScene = -1;
  try {
    enabled = localStorage.getItem("prombee-mascot-animations") !== "false";
    direction =
      localStorage.getItem("prombee-mascot-direction") === "right"
        ? "right"
        : "left";
  } catch {}
  let mouse = { x: 360, y: 120 },
    drag = null,
    suppressClick = false;
  let currentPose = flightPose(performance.now()),
    sceneOrigin = currentPose,
    previousEnvironment = null;
  let customCenter = null;
  let center = { x: 260, y: 210 };
  function resize() {
    width = canvas.clientWidth || 520;
    height = canvas.clientHeight || 420;
    dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    center = customCenter || { x: width / 2, y: height / 2 };
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  function path(points, fill, stroke = null, line = 2) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }
  function line(points, color = INK, lineWidth = 2) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  function ellipse(x, y, rx, ry, fill, stroke = null, lw = 2) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }
  function glow(x, y, r, color) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, "transparent");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function text(value, x, y, size = 14, color = INK) {
    ctx.font = `600 ${size}px "Microsoft YaHei",sans-serif`;
    ctx.textAlign = "center";
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }
  // One articulated reconnaissance unit. Logo DNA: hexagonal shell, dual blue
  // sensors, two blue bands, twin antennae and a circuit trace at the temple.
  function metal(points, bright = false) {
    const g = ctx.createLinearGradient(-70, -70, 60, 65);
    g.addColorStop(0, bright ? "#f5faff" : "#33435b");
    g.addColorStop(0.42, bright ? "#d1dfed" : "#152237");
    g.addColorStop(0.48, bright ? "#f8fcff" : "#233650");
    g.addColorStop(1, bright ? "#7c94af" : "#080f1d");
    path(points, g, bright ? "#a2b7ce" : "#536b87", 0.9);
  }
  function bolt(x, y, r = 1.65) {
    ellipse(x, y, r + 0.8, r + 0.8, "#070f1e", "#7892ae", 0.65);
    line(
      [
        [x - r * 0.5, y],
        [x + r * 0.5, y],
      ],
      "#a6bfd8",
      0.65,
    );
  }
  function circuit(points, color = "#79baff", power = 1) {
    ctx.save();
    ctx.shadowColor = "#2563eb";
    ctx.shadowBlur = 5 * power;
    line(points, color, 1.1);
    ctx.restore();
  }
  function bee(
    x,
    y,
    scale,
    t,
    pose: Partial<ReturnType<typeof flightPose>> = {},
  ) {
    const feeding =
      scene === 2
        ? ease(clamp((t - sceneStart - 1700) / 800)) *
          ease(clamp((11000 - (t - sceneStart)) / 700))
        : 0;
    artwork.draw(ctx, x, y, scale, t, { ...pose, feeding }, mouse);
    if (pose.energy > 0) {
      ctx.save();
      ctx.globalAlpha *= pose.alpha ?? 1;
      ctx.globalAlpha *= pose.energy;
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        ctx.strokeStyle = i ? "#a6dfff" : "#468cf0";
        ctx.lineWidth = 1.2;
        ctx.ellipse(
          x - 15 * scale,
          y,
          95 * scale + i * 9,
          30 * scale + i * 5,
          t * 0.002 + i,
          0.2,
          Math.PI * 1.85,
        );
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  function scenery(t) {
    // Windborne silicon petals / grass-like circuit shards, with sparse trails.
    for (let i = 0; i < 7; i++) {
      const p = (t * 0.00008 + i * 0.147) % 1,
        x = center.x + 195 - p * 390,
        y = center.y + Math.sin(i * 7.3) * 73;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(i + p * 0.9);
      ctx.globalAlpha *= Math.sin(p * Math.PI) * 0.42;
      if (i % 3 === 0) {
        path(
          [
            [-5, 1],
            [3, -4],
            [8, -3],
            [0, 4],
          ],
          "#b7d8ff65",
          "#83a7cd",
          0.6,
        );
        line(
          [
            [-3, 2],
            [5, -2],
          ],
          "#dceaff",
          0.6,
        );
      } else {
        line(
          [
            [-7, 3],
            [0, 0],
            [3, -7],
          ],
          "#83a7cd",
          0.8,
        );
        line(
          [
            [0, 0],
            [8, 0],
          ],
          "#b7d8ff",
          0.6,
        );
      }
      ctx.restore();
    }
  }
  function bug(x, y, s, hit = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    for (let i = -1; i <= 1; i++)
      for (const side of [-1, 1]) {
        line(
          [
            [side * 7, i * 7],
            [side * 15, i * 10 - 5],
            [side * 22, i * 10 + 2],
          ],
          "#12243b",
          3,
        );
        line(
          [
            [side * 7, i * 7],
            [side * 15, i * 10 - 5],
            [side * 22, i * 10 + 2],
          ],
          "#90abc8",
          1,
        );
      }
    metal([
      [0, -17],
      [10, -8],
      [11, 9],
      [0, 18],
      [-11, 9],
      [-10, -8],
    ]);
    path(
      [
        [-7, -7],
        [0, -13],
        [7, -7],
        [5, 9],
        [0, 15],
        [-5, 9],
      ],
      "#355e91",
      "#658cb5",
      0.7,
    );
    circuit(
      [
        [0, -9],
        [0, 10],
      ],
      "#81c5ff",
      0.7,
    );
    line(
      [
        [-5, -12],
        [-9, -21],
      ],
      "#abcce9",
      1,
    );
    line(
      [
        [5, -12],
        [9, -21],
      ],
      "#abcce9",
      1,
    );
    ctx.restore();
  }
  function mech(t) {
    const u = t / 1000,
      deploy = ease(clamp(u / 2.4)),
      combat = u > 3 && u < 12,
      spread = (1 - deploy) * 64,
      action = combatPose(t);
    ctx.save();
    ctx.translate(center.x - 12, center.y + 9);
    ctx.globalAlpha *= 1 - ease(clamp((u - 13) / 3));
    ellipse(0, 101, 108, 7, "#08183120");
    // Four reverse-jointed outriggers: a low, insect-like tactical exoskeleton.
    for (const rear of [true, false])
      for (const side of [-1, 1]) {
        ctx.save();
        const z = rear ? 0.69 : 1;
        ctx.translate(side * spread, spread * 0.2);
        ctx.scale(z, z);
        if (rear) ctx.translate(side * 20, -27);
        const recoil = combat ? Math.sin(u * 6 + side) * 1.2 : 0;
        const hip = [side * 25, 15],
          knee = [side * 64, 47 + recoil],
          foot = [side * 87, 94];
        line([hip, knee, foot], "#07101d", 12);
        line([hip, knee, foot], "#69849e", 4);
        metal(
          [
            [side * 24, 7],
            [side * 44, 11],
            [side * 74, 39],
            [side * 64, 53],
            [side * 49, 34],
            [side * 26, 25],
          ],
          true,
        );
        path(
          [
            [side * 34, 16],
            [side * 43, 19],
            [side * 61, 37],
            [side * 58, 40],
          ],
          BLUE,
        );
        metal([
          [side * 58, 48],
          [side * 69, 45],
          [side * 90, 86],
          [side * 81, 94],
          [side * 72, 69],
        ]);
        // Exposed piston inside a carbon lower leg.
        line(
          [
            [side * 59, 49],
            [side * 76, 82],
          ],
          "#b1c8db",
          3.3,
        );
        line(
          [
            [side * 59, 49],
            [side * 68, 65],
          ],
          "#17263b",
          5.5,
        );
        metal(
          [
            [side * 80, 86],
            [side * 91, 85],
            [side * 104, 98],
            [side * 73, 99],
          ],
          true,
        );
        path(
          [
            [side * 80, 94],
            [side * 98, 95],
            [side * 101, 98],
            [side * 74, 98],
          ],
          "#0a192b",
        );
        circuit(
          [
            [side * 66, 54],
            [side * 79, 80],
          ],
          "#71b5ff",
          0.7,
        );
        bolt(side * 64, 47 + recoil, 4);
        bolt(side * 29, 16, 4);
        ctx.restore();
      }
    // Armature / blue gaskets are visible beneath independent ceramic plates.
    metal([
      [-43, -21],
      [-25, -42],
      [23, -42],
      [44, -22],
      [42, 17],
      [19, 38],
      [-22, 37],
      [-45, 12],
    ]);
    path(
      [
        [-31, -19],
        [-15, -33],
        [17, -33],
        [32, -18],
        [29, 17],
        [14, 28],
        [-17, 27],
        [-32, 12],
      ],
      "#122c4c",
      "#8baec9",
      1,
    );
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * spread, -spread * 0.25);
      metal(
        [
          [side * 5, -38],
          [side * 24, -38],
          [side * 41, -21],
          [side * 33, -10],
          [side * 11, -19],
        ],
        true,
      );
      path(
        [
          [side * 13, -32],
          [side * 22, -32],
          [side * 33, -22],
          [side * 27, -20],
        ],
        BLUE,
        "#86baff",
        0.5,
      );
      metal(
        [
          [side * 35, -6],
          [side * 44, -12],
          [side * 42, 12],
          [side * 23, 32],
          [side * 10, 29],
          [side * 17, 15],
        ],
        true,
      );
      line(
        [
          [side * 37, 1],
          [side * 34, 10],
          [side * 23, 21],
        ],
        "#f5fcff",
        1,
      );
      circuit(
        [
          [side * 31, 4],
          [side * 27, 12],
          [side * 20, 16],
        ],
        "#6fb8ff",
      );
      for (let i = 0; i < 4; i++)
        line(
          [
            [side * (25 + i * 3), -12 + i * 2],
            [side * (29 + i * 3), -9 + i * 2],
          ],
          "#263d56",
          1.7,
        );
      bolt(side * 34, -16, 2);
      bolt(side * 33, 15, 2);
      ctx.restore();
    }
    // Central hatch closes around the single bee as it reaches the cockpit.
    const bay = 1 - ease(clamp((u - 2.6) / 0.9));
    path(
      [
        [0, -24],
        [19, -12],
        [19, 9],
        [0, 21],
        [-19, 9],
        [-19, -12],
      ],
      "#050e1c",
      "#89a7c1",
      1,
    );
    for (const side of [-1, 1]) {
      metal(
        [
          [side * (1 + bay * 13), -22],
          [side * (17 + bay * 8), -11],
          [side * (17 + bay * 8), 8],
          [side * (1 + bay * 13), 19],
        ],
        true,
      );
      circuit(
        [
          [side * (5 + bay * 13), -12],
          [side * (12 + bay * 8), -7],
          [side * (12 + bay * 8), 5],
        ],
        "#77beff",
      );
    }
    // Recessed panoramic lidar. The body is a machine, not a humanoid toy.
    metal(
      [
        [-29, -41],
        [-19, -51],
        [17, -51],
        [30, -41],
        [22, -28],
        [-23, -28],
      ],
      true,
    );
    path(
      [
        [-21, -41],
        [19, -41],
        [22, -35],
        [16, -31],
        [-17, -31],
        [-23, -35],
      ],
      "#06101e",
      "#8eabc8",
      0.8,
    );
    circuit(
      [
        [-16, -36],
        [14, -36],
      ],
      "#7ccaff",
    );
    for (const side of [-1, 1]) {
      line(
        [
          [side * 21, -47],
          [side * 25, -62],
          [side * 32, -67],
        ],
        "#15273e",
        2.8,
      );
      line(
        [
          [side * 21, -47],
          [side * 25, -62],
          [side * 32, -67],
        ],
        "#b6cfdf",
        1,
      );
      ellipse(side * 32, -67, 2, 2, "#91c9ff");
    }
    // Left hand / viewer right: multi-barrel cannon with a real breech and recoil slide.
    ctx.save();
    ctx.translate(46 + spread, -5 - spread * 0.35);
    ctx.rotate(combat ? action.angle : -0.16);
    metal(
      [
        [-11, -17],
        [9, -23],
        [25, -11],
        [17, 9],
        [-9, 9],
      ],
      true,
    );
    bolt(5, -6, 6);
    line(
      [
        [8, 4],
        [22, 18],
      ],
      "#0b192c",
      10,
    );
    line(
      [
        [8, 4],
        [22, 18],
      ],
      "#93b0c7",
      3,
    );
    const recoil = action.firing ? Math.max(0, Math.sin(u * 25)) * 2 : 0;
    ctx.translate(-recoil, 0);
    metal([
      [8, 12],
      [39, 6],
      [48, 16],
      [45, 36],
      [12, 39],
    ]);
    metal(
      [
        [12, 12],
        [35, 9],
        [38, 15],
        [17, 19],
      ],
      true,
    );
    for (let i = 0; i < 3; i++) {
      line(
        [
          [35, 14 + i * 8],
          [82, 14 + i * 8],
        ],
        "#07101c",
        5.8,
      );
      line(
        [
          [36, 13 + i * 8],
          [82, 13 + i * 8],
        ],
        "#8daac2",
        1.3,
      );
    }
    metal(
      [
        [65, 10],
        [72, 9],
        [74, 34],
        [67, 37],
      ],
      true,
    );
    ellipse(19, 25, 7, 7, "#0b182a", "#819fba", 1);
    bolt(19, 25, 3.4);
    circuit(
      [
        [25, 28],
        [35, 26],
      ],
      "#76baff",
    );
    if (action.firing) {
      const burst = Math.max(0, Math.sin(u * 27));
      ctx.save();
      ctx.globalAlpha *= burst;
      path(
        [
          [83, 14],
          [99, 10],
          [93, 20],
          [114, 23],
          [94, 27],
          [101, 37],
          [83, 32],
        ],
        "#d1edff",
      );
      circuit(
        [
          [86, 23],
          [119, 23],
        ],
        "#89bcff",
      );
      ctx.restore();
    }
    ctx.restore();
    // The firing line starts at the rotating muzzle and terminates on the live target.
    if (combat) {
      if (action.alive) bug(action.target.x, action.target.y, 0.52);
      else
        impactShards(
          action.target.x,
          action.target.y,
          (action.phase - 0.7) / 0.3,
        );
      if (action.firing) {
        const p = (u * 17) % 1;
        line(
          [
            [
              mix(action.muzzle.x, action.target.x, p),
              mix(action.muzzle.y, action.target.y, p),
            ],
            [
              mix(action.muzzle.x, action.target.x, Math.min(1, p + 0.21)),
              mix(action.muzzle.y, action.target.y, Math.min(1, p + 0.21)),
            ],
          ],
          "#bcf1ff",
          1.8,
        );
      }
    }
    // The blade arc physically crosses the second bug before its impact effects start.
    line(
      [
        [-47, -6],
        [-66, 17],
        [action.wrist.x, action.wrist.y],
      ],
      "#081426",
      13,
    );
    line(
      [
        [-47, -6],
        [-66, 17],
        [action.wrist.x, action.wrist.y],
      ],
      "#a6c1de",
      4,
    );
    metal(
      [
        [-59, 10],
        [-66, 5],
        [-83, -1],
        [-87, 10],
        [-76, 20],
        [-64, 24],
      ],
      true,
    );
    bolt(-66, 17, 4);
    bolt(action.wrist.x, action.wrist.y, 4);
    ctx.save();
    ctx.translate(action.wrist.x, action.wrist.y);
    ctx.rotate(combat ? action.bladeAngle : 1.45);
    path(
      [
        [-7, -9],
        [10, -7],
        [80, 0],
        [27, 8],
        [8, 7],
      ],
      "#e8f7ff",
      "#679dca",
      1,
    );
    path(
      [
        [8, 1],
        [78, 0],
        [27, 8],
      ],
      "#6e92b6",
    );
    circuit(
      [
        [9, -5],
        [78, 0],
      ],
      "#8eeaff",
      1.5,
    );
    ctx.restore();
    if (combat) {
      if (action.bladeAlive)
        bug(action.bladeTarget.x, action.bladeTarget.y, 0.55);
      else
        impactShards(
          action.bladeTarget.x,
          action.bladeTarget.y,
          (action.bladePhase - 0.52) / 0.48,
        );
      if (action.bladePhase > 0.35 && action.bladePhase < 0.68) {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = "#b7eaff80";
        ctx.lineWidth = 7;
        ctx.arc(
          action.wrist.x,
          action.wrist.y,
          76,
          action.bladeAngle - 0.35,
          action.bladeAngle,
        );
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }
  function impactShards(x, y, p) {
    ctx.save();
    ctx.globalAlpha *= 1 - clamp(p);
    glow(x, y, 14 * (1 - clamp(p)), "#b4eaff90");
    for (let i = 0; i < 9; i++) {
      const a = i * 2.399,
        r = clamp(p) * 65;
      path(
        [
          [x + Math.cos(a) * r, y + Math.sin(a) * r],
          [x + Math.cos(a) * (r + 9), y + Math.sin(a) * (r + 9)],
          [x + Math.cos(a + 0.2) * (r + 5), y + Math.sin(a + 0.2) * (r + 5)],
        ],
        i % 2 ? "#c1e9ff" : "#203e65",
      );
    }
    ctx.restore();
  }
  let sleepGlyph;
  function sleepZ(x, y, size) {
    if (!sleepGlyph) {
      sleepGlyph = document.createElement("canvas");
      sleepGlyph.width = sleepGlyph.height = 32;
      const glyph = sleepGlyph.getContext("2d");
      glyph.font = '600 20px "Microsoft YaHei",sans-serif';
      glyph.fillStyle = "#83a7d1";
      glyph.textAlign = "center";
      glyph.fillText("Z", 16, 24);
    }
    const scale = size / 20;
    ctx.drawImage(
      sleepGlyph,
      x - 16 * scale,
      y - 24 * scale,
      32 * scale,
      32 * scale,
    );
  }
  function sleep(t) {
    const u = t / 1000;
    if (u > 1.5 && u < 12) {
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const p = (u * 0.32 + i / 3) % 1;
        ctx.globalAlpha = Math.sin(p * Math.PI) * ease(clamp((u - 1.5) / 1));
        sleepZ(center.x + 51 + p * 32, center.y - 12 - p * 61, 11 + p * 9);
      }
      ctx.restore();
    }
    ctx.save();
    ctx.translate(center.x - 7, center.y + 58);
    // A low maintenance cradle under the sleeping bee.
    metal([
      [-66, -5],
      [-49, -13],
      [45, -13],
      [64, -5],
      [49, 3],
      [-51, 3],
    ]);
    line(
      [
        [-50, -6],
        [49, -6],
      ],
      "#8cacc8",
      1,
    );
    for (const side of [-1, 1]) {
      metal(
        [
          [side * 53, -6],
          [side * 66, -18],
          [side * 72, -16],
          [side * 61, 1],
        ],
        true,
      );
      circuit(
        [
          [side * 55, -3],
          [side * 64, -13],
        ],
        "#6faaf3",
        0.5,
      );
    }
    for (let i = 0; i < 5; i++)
      ellipse(
        -15 + i * 7,
        -1,
        1,
        1,
        i === Math.floor(u * 0.5) % 5 ? "#a6d7ff" : "#385575",
      );
    ctx.restore();
  }
  function flower(t) {
    const u = t / 1000,
      cx = center.x - 4,
      cy = center.y + 39,
      charge = clamp((u - 3) / 7);
    ctx.save();
    ctx.translate(cx, cy);
    // Mechanical iris petals fold open around a token transfer core.
    line(
      [
        [0, 12],
        [0, 87],
      ],
      "#0b1729",
      8,
    );
    line(
      [
        [-2, 18],
        [-2, 86],
      ],
      "#9bb7d2",
      2,
    );
    circuit(
      [
        [1, 28],
        [1, 71],
        [13, 80],
      ],
      "#7bb8ff",
      0.6,
    );
    metal([
      [-24, 84],
      [24, 84],
      [37, 94],
      [-37, 94],
    ]);
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3 + u * 0.06);
      metal(
        [
          [9, -6],
          [32, -14],
          [52, -9],
          [44, 6],
          [25, 14],
          [9, 6],
        ],
        i % 2 === 0,
      );
      circuit(
        [
          [18, 0],
          [36, -6],
          [44, -5],
        ],
        "#82c5ff",
        0.6,
      );
      bolt(24, 0, 2);
      ctx.restore();
    }
    ellipse(0, 0, 16, 16, "#081628", "#81a7ce", 1.4);
    const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 12);
    g.addColorStop(0, "#edfaff");
    g.addColorStop(0.4, "#69b6ff");
    g.addColorStop(1, "#1e4980");
    ellipse(0, 0, 11, 11, g);
    if (u > 2 && u < 11) {
      ctx.save();
      ctx.globalAlpha *= clamp(u - 2) * clamp(11 - u);
      const feeding =
        ease(clamp((t - 1700) / 800)) * ease(clamp((11000 - t) / 700));
      const mouth = mouthPoint(currentPose, feeding),
        bx = mouth.x + center.x - cx,
        by = mouth.y + center.y - cy;
      line(
        [
          [0, -8],
          [bx, by],
        ],
        "#70b8ff40",
        6,
      );
      circuit(
        [
          [0, -8],
          [bx, by],
        ],
        "#a8ddff",
        0.8,
      );
      for (let i = 0; i < 6; i++) {
        const p = (u * 0.6 + i / 6) % 1,
          x = bx * p,
          y = mix(-8, by, p);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p * 3);
        path(
          [
            [-2, -4],
            [3, -4],
            [4, 2],
            [-2, 4],
          ],
          "#bce6ff",
        );
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.restore();
    const bx = center.x + currentPose.x,
      by = center.y + currentPose.y;
    if (u > 10 && u < 13) {
      const p = clamp((u - 10) / 3),
        fade = Math.sin(p * Math.PI);
      ctx.save();
      ctx.translate(bx, by);
      ctx.globalAlpha *= fade;
      for (let i = 0; i < 3; i++) {
        const radius = 45 + ((p + i / 3) % 1) * 85;
        ctx.beginPath();
        ctx.strokeStyle = i % 2 ? "#a6dfff" : "#468cf0";
        ctx.lineWidth = 1.2;
        ctx.ellipse(
          0,
          0,
          radius,
          radius * 0.38,
          u * 0.7 + i,
          0.2,
          Math.PI * 1.85,
        );
        ctx.stroke();
      }
      for (let i = 0; i < 14; i++) {
        const a = i * 2.399,
          r = 30 + p * 105;
        line(
          [
            [Math.cos(a) * r, Math.sin(a) * r],
            [Math.cos(a) * (r + 8), Math.sin(a) * (r + 8)],
          ],
          "#88c2ff",
          1,
        );
      }
      ctx.restore();
    }
  }
  function sting(t) {
    const u = t / 1000,
      hit = 1.05;
    if (u >= hit) {
      const p = clamp((u - hit) / 0.24),
        fade = 1 - ease(clamp((u - 2.8) / 1.5)),
        // Freeze the fracture at the stinger's actual contact point. It must
        // not drift with the recovering body or appear behind the opposite end.
        impact = scenePose(3, hit * 1000, sceneStart + hit * 1000, sceneOrigin),
        tipX = STINGER_TIP.x * impact.scale,
        tipY = STINGER_TIP.y * impact.scale,
        x =
          center.x +
          impact.x +
          tipX * Math.cos(impact.rotation) -
          tipY * Math.sin(impact.rotation),
        y =
          center.y +
          impact.y +
          tipX * Math.sin(impact.rotation) +
          tipY * Math.cos(impact.rotation);
      ctx.save();
      ctx.globalAlpha *= fade;
      ctx.beginPath();
      ctx.arc(x, y, CRACK_RADIUS, 0, Math.PI * 2);
      ctx.clip();
      glow(x, y, 45 * (1 - p) + 8, "#e5f7ffdd");
      if (u - hit < 0.23) {
        ctx.save();
        ctx.globalAlpha *= 1 - p;
        ctx.beginPath();
        ctx.strokeStyle = "#d5f7ff";
        ctx.lineWidth = 7 * (1 - p) + 0.5;
        ctx.arc(x, y, 12 + p * 75, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      for (let i = 0; i < 17; i++) {
        const a = i * 2.399,
          reach = (40 + ((i * 17) % 52)) * p,
          pts = [[x, y]];
        for (let j = 1; j <= 5; j++) {
          let r = (reach * j) / 5,
            aa = a + Math.sin(i * 5 + j * 3) * 0.09;
          pts.push([x + Math.cos(aa) * r, y + Math.sin(aa) * r]);
        }
        line(pts, "#0d20335e", 3.2);
        line(
          pts.map(([a, b]) => [a - 1, b - 1]),
          "#f1fbffeb",
          1.2,
        );
        for (let j = 2; j < 5; j++) {
          const [xx, yy] = pts[j];
          line(
            [
              [xx, yy],
              [xx + Math.cos(a + 0.7) * 25, yy + Math.sin(a + 0.7) * 25],
              [xx + Math.cos(a + 0.85) * 49, yy + Math.sin(a + 0.85) * 49],
            ],
            "#e4f3ffe0",
            1,
          );
        }
      }
      // Faceted glass fragments catch opposing highlights.
      for (let i = 0; i < 11; i++) {
        const a = i * 0.571,
          r = 12 + i * 4,
          xx = x + Math.cos(a) * r,
          yy = y + Math.sin(a) * r;
        path(
          [
            [xx, yy],
            [xx + Math.cos(a + 0.2) * 55, yy + Math.sin(a + 0.2) * 55],
            [xx + Math.cos(a + 0.7) * 36, yy + Math.sin(a + 0.7) * 36],
          ],
          "#d7f1ff10",
          "#effbff90",
          0.6,
        );
      }
      ctx.restore();
    }
  }
  const hitCanvas = document.createElement("canvas"),
    hitContext = hitCanvas.getContext("2d", { willReadFrequently: true });
  let lastHit = -Infinity;
  function updateHitRegion(now, force = false) {
    if (!force && now - lastHit < 100) return;
    lastHit = now;
    const step = 3;
    hitCanvas.width = Math.ceil(width / step);
    hitCanvas.height = Math.ceil(height / step);
    hitContext.drawImage(canvas, 0, 0, hitCanvas.width, hitCanvas.height);
    const pixels = hitContext.getImageData(
      0,
      0,
      hitCanvas.width,
      hitCanvas.height,
    );
    if (!pixels?.data) return;
    if (enabled && !artwork.loaded()) return;
    const rectangles = alphaRegions(
      pixels.data,
      hitCanvas.width,
      hitCanvas.height,
      step,
    );
    if (!menu.hidden) {
      const r = menu.getBoundingClientRect();
      rectangles.push([r.left, r.top, r.width, r.height]);
    }
    send("hitRegion", { rectangles });
  }
  function tick(now) {
    if (destroyed) return;
    frame = requestAnimationFrame(tick);
    draw(now);
  }
  function draw(now) {
    if (destroyed) return;
    if (!visible) return;
    if (!enabled && now - last < 1000 / 12) return;
    last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!enabled) {
      if (logo.complete)
        ctx.drawImage(logo, center.x - 40, center.y - 40, 80, 80);
      updateHitRegion(now);
      return;
    }
    const screenMouse = mouse;
    ctx.save();
    if (direction === "left") {
      ctx.translate(center.x * 2, 0);
      ctx.scale(-1, 1);
      mouse = { x: center.x * 2 - mouse.x, y: mouse.y };
    }
    if (scene < 0 && now >= nextIdle) {
      play((lastScene + 1) % SCENES.length, now);
    }
    const t = now - sceneStart;
    if (scene >= 0 && t >= SCENES[scene].duration) {
      scene = -1;
      previousEnvironment = null;
      nextIdle = now + IDLE_DELAY;
      send("sceneEnd");
    }
    currentPose =
      scene < 0 ? flightPose(now) : scenePose(scene, t, now, sceneOrigin);
    const environmentOpacity = (index, elapsed) =>
      ease(clamp(elapsed / 650)) *
      (1 - ease(clamp((elapsed - (SCENES[index].duration - 1800)) / 1800)));
    const strength = scene < 0 ? 0 : environmentOpacity(scene, t);
    ctx.save();
    ctx.globalAlpha = 1 - strength * 0.85;
    scenery(now);
    ctx.restore();
    if (previousEnvironment) {
      const opacity =
        previousEnvironment.opacity *
        (1 - ease(clamp((now - previousEnvironment.interrupted) / 650)));
      if (opacity > 0) {
        ctx.save();
        ctx.globalAlpha = opacity;
        [mech, sleep, flower, sting][previousEnvironment.index](
          now - previousEnvironment.started,
        );
        ctx.restore();
      } else previousEnvironment = null;
    }
    if (scene >= 0) {
      ctx.save();
      ctx.globalAlpha = strength;
      [mech, sleep, flower, sting][scene](t);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(center.x + currentPose.x, center.y + currentPose.y);
    ctx.rotate(currentPose.rotation);
    // Transform the pointer back into the bee's coordinate space as it turns.
    const originalMouse = mouse,
      dx = mouse.x - center.x - currentPose.x,
      dy = mouse.y - center.y - currentPose.y;
    mouse = {
      x:
        dx * Math.cos(-currentPose.rotation) -
        dy * Math.sin(-currentPose.rotation),
      y:
        dx * Math.sin(-currentPose.rotation) +
        dy * Math.cos(-currentPose.rotation),
    };
    bee(0, 0, currentPose.scale, now, currentPose);
    mouse = originalMouse;
    ctx.restore();
    ctx.restore();
    mouse = screenMouse;
    updateHitRegion(now);
  }
  function closeMenu() {
    const wasOpen = !menu.hidden;
    menu.hidden = true;
    if (wasOpen) send("menuClose");
  }
  function play(index, now = performance.now()) {
    if (index < 0 || index >= SCENES.length) return;
    sceneOrigin =
      scene < 0
        ? flightPose(now)
        : scenePose(scene, now - sceneStart, now, sceneOrigin);
    if (scene >= 0) {
      const elapsed = now - sceneStart;
      previousEnvironment = {
        index: scene,
        started: sceneStart,
        interrupted: now,
        opacity:
          ease(clamp(elapsed / 650)) *
          (1 - ease(clamp((elapsed - (SCENES[scene].duration - 1800)) / 1800))),
      };
    }
    if (!enabled) {
      enabled = true;
      save();
    }
    scene = index;
    lastScene = index;
    sceneStart = now;
    nextIdle = now + IDLE_DELAY;
    closeMenu();
    send("scene", { index });
  }
  function save() {
    send("settings", { enabled, direction });
    try {
      localStorage.setItem("prombee-mascot-animations", String(enabled));
      localStorage.setItem("prombee-mascot-direction", direction);
    } catch {}
  }
  function action(name) {
    closeMenu();
    nextIdle = performance.now() + IDLE_DELAY;
    if (name === "toggle") {
      enabled = !enabled;
      scene = -1;
      previousEnvironment = null;
      save();
    } else if (name === "left" || name === "right") {
      direction = name;
      save();
    } else if (name === "hide") {
      visible = false;
      send("hide");
    } else if (name.startsWith("scene")) play(Number(name.slice(5)));
    else send("open");
  }
  function showMenu(x, y) {
    nextIdle = performance.now() + IDLE_DELAY;
    menu.replaceChildren();
    for (const [label, name] of [
      [t("打开编辑器"), "open"],
      [t("隐藏悬浮球"), "hide"],
      [enabled ? t("取消动画") : t("开启动画"), "toggle"],
      direction === "right" ? [t("← 向左飞行"), "left"] : [t("向右飞行 →"), "right"],
      ...SCENES.map((s, i) => [t("播放待机动画 {0}", i + 1), `scene${i}`]),
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.role =
        name === "left" || name === "right" ? "menuitemradio" : "menuitem";
      if (b.role === "menuitemradio")
        b.setAttribute("aria-checked", String(direction === name));
      b.textContent = label;
      b.onclick = () => action(name);
      menu.append(b);
    }
    menu.hidden = false;
    send("menu");
    menu.style.left =
      Math.max(6, Math.min(x, width - (menu.offsetWidth || 130) - 6)) + "px";
    menu.style.top =
      Math.max(6, Math.min(y, height - menu.offsetHeight - 6)) + "px";
    updateHitRegion(performance.now(), true);
    menu.querySelector("button").focus();
  }
  const events = {
    contextmenu: (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY);
    },
    pointermove: (e) => {
      if (!nativeDrag && !globalCursor) mouse = { x: e.clientX, y: e.clientY };
      if (drag) {
        const dx = e.screenX - drag.x,
          dy = e.screenY - drag.y;
        if (Math.hypot(dx, dy) > 5) {
          suppressClick = true;
          if (!nativeDrag) send("drag", { dx, dy });
          drag.x = e.screenX;
          drag.y = e.screenY;
        }
      }
    },
    pointerdown: (e) => {
      if (e.button !== 0) return;
      nextIdle = performance.now() + IDLE_DELAY;
      closeMenu();
      drag = { x: e.screenX, y: e.screenY };
      suppressClick = false;
      if (!nativeDrag) canvas.setPointerCapture?.(e.pointerId);
    },
    pointercancel: () => {
      drag = null;
      suppressClick = true;
    },
    pointerup: (e) => {
      drag = null;
      canvas.releasePointerCapture?.(e.pointerId);
    },
    click: () => {
      if (suppressClick) return;
      nextIdle = performance.now() + IDLE_DELAY;
      send("open");
    },
    keydown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        send("open");
      }
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        showMenu(center.x, center.y);
      }
      if (e.key === "Escape") {
        closeMenu();
        send("open");
      }
    },
  };
  for (const [name, fn] of Object.entries(events))
    canvas.addEventListener(name, fn);
  menu.addEventListener("keydown", (e) => {
    const buttons = [...menu.querySelectorAll("button")],
      i = buttons.indexOf(document.activeElement);
    if (e.key === "Escape") {
      closeMenu();
      canvas.focus();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      buttons[
        (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length
      ].focus();
    }
  });
  frame = requestAnimationFrame(tick);
  // Some transparent native WebViews stop their frame clock while being remapped.
  // A single fallback draws only when RAF has stopped, without accumulating RAF callbacks.
  const fallback = setInterval(() => {
    const now = performance.now();
    if (visible && enabled && now - last > 40) draw(now);
  }, 16);
  const api = {
    ready: artwork.ready,
    inspectArtworkPixel: (x, y) => [...(artwork.inspectPixel(x, y) || [])],
    play,
    showMenu,
    receive(
      command: string,
      data: {
        x?: number;
        y?: number;
        enabled?: boolean;
        nativeDrag?: boolean;
        direction?: string;
        [key: string]: any;
      } = {},
    ) {
      if (command === "anchor") {
        customCenter = data.x === undefined ? null : data;
        resize();
      }
      // Resizing a transparent GTK WebView can suspend both RAF and JS timers.
      // The host's frame pulse only draws when the renderer's own clock is stale.
      if (command === "frame" && visible) {
        const now = performance.now();
        if (now - last > 12) draw(now);
      }
      if (command === "interaction") nextIdle = performance.now() + IDLE_DELAY;
      if (
        command === "cursor" &&
        Number.isFinite(data.x) &&
        Number.isFinite(data.y)
      ) {
        globalCursor = true;
        mouse = { x: data.x, y: data.y };
      }
      if (command === "settings") {
        enabled = data.enabled !== false;
        nativeDrag = data.nativeDrag === true;
        direction = data.direction === "right" ? "right" : "left";
        scene = -1;
        previousEnvironment = null;
      }
      if (command === "show") {
        visible = true;
        scene = -1;
        previousEnvironment = null;
        nextIdle = performance.now() + IDLE_DELAY;
        closeMenu();
        resize();
      }
      if (command === "pause") {
        visible = false;
        closeMenu();
      }
    },
    state: () => ({
      artworkReady: artwork.loaded(),
      artworkSource: "bee-source.png",
      enabled,
      direction,
      nativeDrag,
      scene,
      visible,
      nextIdle,
      pose: { ...currentPose },
      cursor: { ...mouse },
      frames: frame,
      last,
    }),
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame);
      clearInterval(fallback);
      observer.disconnect();
      for (const [name, fn] of Object.entries(events))
        canvas.removeEventListener(name, fn);
    },
  };
  return api;
}
if (document.body.classList.contains("mascot-surface")) {
  const send = (action, data = {}) => {
    const msg = { action, ...data };
    if (window.pywebview?.api?.mascot) window.pywebview.api.mascot(msg);
    else
      window.webkit?.messageHandlers?.mascot?.postMessage(JSON.stringify(msg));
  };
  window.prombeeMascot = mountMascot(
    document.getElementById("mascotCanvas"),
    document.getElementById("mascotMenu"),
    send,
  );
  window.prombeeMascot.ready
    .then(() => send("ready"))
    .catch((error) => window.prombeeErrors?.push({ message: error.message }));
  window.addEventListener("pywebviewready", () =>
    window.prombeeMascot.ready.then(() => send("ready")),
  );
}

import * as THREE from 'three';

// Moves KOORO around the floor: walk / run / hop to points, turn to face the
// viewer, and find spots relative to the camera frame (just outside the left
// or right edge, so KOORO can peek in). The motion clips do the legs; this
// only moves and turns the root, at speeds that match each gait's stride.

const SPEED = { walk: 0.55, run: 1.25, hop: 0.95, hover: 1.0, sneak: 0.32 };
const UP = new THREE.Vector3(0, 1, 0);

export function createLocomotion(root, app) {
  const pos = root.position;
  let yaw = root.rotation.y;
  let move = null; // { target, speed, resolve, reject, arriveYaw }
  let turn = null; // { yaw, resolve }

  const angleTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  const yawToward = (x, z) => Math.atan2(x - pos.x, z - pos.z);
  const cameraYaw = () => {
    const c = app?.camera?.position;
    return c ? yawToward(c.x, c.z) : 0;
  };

  const loco = {
    get moving() { return !!move; },
    get yaw() { return yaw; },
    position: pos,

    // a point on the floor in camera-frame terms: u = -1 / +1 are the left /
    // right frame edges at the orbit target's depth, depth moves toward (+) or
    // away from (-) the camera
    framePoint(u, depth = 0) {
      const cam = app.camera, target = app.controls.target;
      const fwd = new THREE.Vector3().subVectors(target, cam.position).setY(0).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
      const dist = cam.position.distanceTo(target);
      const halfW = dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect;
      return new THREE.Vector3(target.x, 0, target.z).addScaledVector(right, u * halfW).addScaledVector(fwd, -depth);
    },
    // floor spot (at the stage's depth) whose upright body shows up at a given
    // horizontal screen position: ndcX -1 = left frame edge, +1 = right edge
    screenPoint(ndcX, ndcY = 0.25) {
      const cam = app.camera, target = app.controls.target;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), cam);
      const fwd = new THREE.Vector3().subVectors(target, cam.position).setY(0).normalize();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(fwd, target);
      const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
      return (hit || this.framePoint(ndcX)).setY(0);
    },
    // how far past the edge KOORO must stand for its body to be fully hidden
    offscreenU(side, margin = 0.85) {
      const cam = app.camera, dist = cam.position.distanceTo(app.controls.target);
      const halfW = dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect;
      return side * (1 + margin / halfW);
    },
    teleport(p, faceYaw = null) {
      move?.reject?.(new Error('teleported'));
      move = null;
      pos.set(p.x, 0, p.z);
      if (faceYaw !== null) yaw = faceYaw;
    },
    // walk/run/hop to a floor point; resolves on arrival
    goTo(p, { gait = 'walk', speed, face = 'camera' } = {}) {
      move?.reject?.(new Error('redirected'));
      return new Promise((resolve, reject) => {
        move = { target: new THREE.Vector3(p.x, 0, p.z), speed: speed ?? SPEED[gait] ?? 0.55, resolve, reject, face };
      });
    },
    turnTo(target = 'camera') {
      return new Promise((resolve) => {
        turn = { yaw: target === 'camera' ? cameraYaw() : target, resolve };
      });
    },
    stop() {
      move?.reject?.(new Error('stopped'));
      move = null;
    },
    faceCameraYaw: cameraYaw,
    update(dt) {
      if (move) {
        const d = new THREE.Vector3().subVectors(move.target, pos);
        const dist = d.length();
        if (dist < 0.02) {
          const m = move;
          move = null;
          if (m.face === 'camera') turn = { yaw: cameraYaw(), resolve: () => {} };
          m.resolve();
        } else {
          // turn toward travel direction, then step forward
          const want = Math.atan2(d.x, d.z);
          const da = angleTo(yaw, want);
          yaw += THREE.MathUtils.clamp(da, -6 * dt, 6 * dt);
          const facing = Math.max(0, Math.cos(da));
          pos.addScaledVector(d.normalize(), Math.min(dist, move.speed * dt * (0.25 + 0.75 * facing)));
        }
      } else if (turn) {
        const da = angleTo(yaw, turn.yaw);
        yaw += THREE.MathUtils.clamp(da, -4.5 * dt, 4.5 * dt);
        if (Math.abs(da) < 0.01) { const t = turn; turn = null; t.resolve(); }
      }
      root.rotation.y = yaw;
    },
  };
  return loco;
}

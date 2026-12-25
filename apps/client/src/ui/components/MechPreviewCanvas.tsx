import React, { useEffect, useRef } from 'react';
import {
  CHASSIS_CONFIG,
  UTILITY_CONFIG,
  WEAPON_CONFIG,
  type ChassisId,
  type UtilityId,
  type WeaponId,
} from '@iron-vanguard/shared';
import { hexNumberToCss } from '../utils.js';

export interface MechPreviewCanvasProps {
  chassis: ChassisId;
  weapon: WeaponId;
  utility: UtilityId;
  size?: number;
  animated?: boolean;
  className?: string;
}

function drawChassisHull(
  ctx: CanvasRenderingContext2D,
  chassis: ChassisId,
  primary: string,
  accent: string,
  scale: number
): void {
  ctx.save();
  ctx.fillStyle = '#151c24';
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.2;

  if (chassis === 'tank') {
    // Heavy octagonal/hexagonal breacher hull with armored side sponsons
    const r = 34 * scale;
    ctx.beginPath();
    ctx.moveTo(r * 0.9, -r * 0.48);
    ctx.lineTo(r * 0.9, r * 0.48);
    ctx.lineTo(r * 0.35, r * 0.95);
    ctx.lineTo(-r * 0.55, r * 0.95);
    ctx.lineTo(-r * 0.95, r * 0.45);
    ctx.lineTo(-r * 0.95, -r * 0.45);
    ctx.lineTo(-r * 0.55, -r * 0.95);
    ctx.lineTo(r * 0.35, -r * 0.95);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner armor plate
    ctx.fillStyle = `${primary}30`;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.rect(-r * 0.55, -r * 0.58, r * 1.05, r * 1.16);
    ctx.fill();
    ctx.stroke();
  } else if (chassis === 'sniper') {
    // Sleek elongated chevron recon frame
    const r = 34 * scale;
    ctx.beginPath();
    ctx.moveTo(r * 1.12, 0);
    ctx.lineTo(r * 0.2, r * 0.62);
    ctx.lineTo(-r * 0.95, r * 0.85);
    ctx.lineTo(-r * 0.58, 0);
    ctx.lineTo(-r * 0.95, -r * 0.85);
    ctx.lineTo(r * 0.2, -r * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Trim stripes
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(r * 0.72, 0);
    ctx.lineTo(-r * 0.42, r * 0.36);
    ctx.moveTo(r * 0.72, 0);
    ctx.lineTo(-r * 0.42, -r * 0.36);
    ctx.stroke();
  } else if (chassis === 'support') {
    // Cross-plated tactical sustain chassis
    const r = 32 * scale;
    const arm = r * 0.38;
    ctx.beginPath();
    ctx.moveTo(-arm, -r);
    ctx.lineTo(arm, -r);
    ctx.lineTo(arm, -arm);
    ctx.lineTo(r, -arm);
    ctx.lineTo(r, arm);
    ctx.lineTo(arm, arm);
    ctx.lineTo(arm, r);
    ctx.lineTo(-arm, r);
    ctx.lineTo(-arm, arm);
    ctx.lineTo(-r, arm);
    ctx.lineTo(-r, -arm);
    ctx.lineTo(-arm, -arm);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Support emitter nodes
    ctx.fillStyle = `${primary}38`;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    // Flanker: aggressive swept-wing triangle interceptor
    const r = 34 * scale;
    ctx.beginPath();
    ctx.moveTo(r * 1.08, 0);
    ctx.lineTo(-r * 0.45, r * 0.95);
    ctx.lineTo(-r * 0.85, r * 0.42);
    ctx.lineTo(-r * 0.55, 0);
    ctx.lineTo(-r * 0.85, -r * 0.42);
    ctx.lineTo(-r * 0.45, -r * 0.95);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Swept wing accents
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(r * 0.4, 0);
    ctx.lineTo(-r * 0.55, r * 0.65);
    ctx.moveTo(r * 0.4, 0);
    ctx.lineTo(-r * 0.55, -r * 0.65);
    ctx.stroke();
  }

  ctx.restore();
}

function drawWeaponTurret(
  ctx: CanvasRenderingContext2D,
  weapon: WeaponId,
  weaponColor: string,
  utilityColor: string,
  scale: number
): void {
  ctx.save();

  // Turret housing
  ctx.fillStyle = '#0d1217';
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, 12 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Weapon barrel(s) pointing +X
  ctx.strokeStyle = weaponColor;
  ctx.fillStyle = weaponColor;

  if (weapon === 'autocannon') {
    ctx.lineWidth = 2.6 * scale;
    ctx.beginPath();
    ctx.moveTo(6 * scale, -4.5 * scale);
    ctx.lineTo(36 * scale, -4.5 * scale);
    ctx.moveTo(6 * scale, 4.5 * scale);
    ctx.lineTo(36 * scale, 4.5 * scale);
    ctx.stroke();
    // Muzzle clamp
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(26 * scale, -6.5 * scale, 4 * scale, 13 * scale);
  } else if (weapon === 'railgun') {
    // Long twin electromagnetic rails
    ctx.lineWidth = 2.2 * scale;
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(6 * scale, -4 * scale);
    ctx.lineTo(46 * scale, -2.5 * scale);
    ctx.moveTo(6 * scale, 4 * scale);
    ctx.lineTo(46 * scale, 2.5 * scale);
    ctx.stroke();
    // Glowing inner rail channel
    ctx.strokeStyle = weaponColor;
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.moveTo(10 * scale, 0);
    ctx.lineTo(44 * scale, 0);
    ctx.stroke();
  } else if (weapon === 'repair_beam') {
    // Pronged emitter dish
    ctx.lineWidth = 2.4 * scale;
    ctx.beginPath();
    ctx.moveTo(8 * scale, -6 * scale);
    ctx.lineTo(28 * scale, -10 * scale);
    ctx.moveTo(8 * scale, 6 * scale);
    ctx.lineTo(28 * scale, 10 * scale);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(24 * scale, 0, 5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = `${weaponColor}bb`;
    ctx.fill();
  } else {
    // Plasma shotgun: heavy wide scatter-muzzle
    ctx.fillStyle = '#334155';
    ctx.fillRect(8 * scale, -7 * scale, 20 * scale, 14 * scale);
    ctx.strokeStyle = weaponColor;
    ctx.lineWidth = 2 * scale;
    ctx.strokeRect(8 * scale, -7 * scale, 20 * scale, 14 * scale);
    ctx.fillStyle = weaponColor;
    ctx.fillRect(26 * scale, -5 * scale, 5 * scale, 10 * scale);
  }

  // Reactor core (utility color glow)
  ctx.beginPath();
  ctx.arc(0, 0, 5.2 * scale, 0, Math.PI * 2);
  ctx.fillStyle = utilityColor;
  ctx.shadowColor = utilityColor;
  ctx.shadowBlur = 10;
  ctx.fill();

  ctx.restore();
}

export const MechPreviewCanvas: React.FC<MechPreviewCanvasProps> = ({
  chassis,
  weapon,
  utility,
  size = 136,
  animated = false,
  className,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    const chassisCfg = CHASSIS_CONFIG[chassis] ?? CHASSIS_CONFIG.tank;
    const weaponCfg = WEAPON_CONFIG[weapon] ?? WEAPON_CONFIG.autocannon;
    const utilityCfg = UTILITY_CONFIG[utility] ?? UTILITY_CONFIG.aegis_shield;

    const primary = hexNumberToCss(chassisCfg.colorPrimary);
    const accent = hexNumberToCss(chassisCfg.colorAccent);
    const weaponColor = hexNumberToCss(weaponCfg.color);
    const utilityColor = hexNumberToCss(utilityCfg.color);

    let rafId = 0;
    const startTime = performance.now();

    const render = (now: number) => {
      const t = (now - startTime) / 1000;
      const hullAngle = animated ? -Math.PI / 4 + Math.sin(t * 0.55) * 0.25 : -Math.PI / 4;
      const turretAngle = animated ? -Math.PI / 4 + t * 0.45 : -Math.PI / 6;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const scale = size / 140;

      // Subtle radial core aura
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.46);
      grad.addColorStop(0, `${primary}24`);
      grad.addColorStop(0.65, `${primary}08`);
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Tactical radar ring + cardinal ticks
      const ringR = size * 0.42;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR * 0.68, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Cardinal ticks
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (ringR - 4), cy + Math.sin(a) * (ringR - 4));
        ctx.lineTo(cx + Math.cos(a) * (ringR + 3), cy + Math.sin(a) * (ringR + 3));
        ctx.stroke();
      }

      // Hull
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(hullAngle);
      drawChassisHull(ctx, chassis, primary, accent, scale);
      ctx.restore();

      // Independent Turret + Weapon
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(turretAngle);
      drawWeaponTurret(ctx, weapon, weaponColor, utilityColor, scale);
      ctx.restore();

      ctx.restore();

      if (animated) {
        rafId = requestAnimationFrame(render);
      }
    };

    rafId = requestAnimationFrame(render);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [chassis, weapon, utility, size, animated]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      className={className}
    />
  );
};

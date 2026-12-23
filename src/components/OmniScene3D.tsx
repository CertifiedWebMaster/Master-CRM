import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface OmniScene3DProps {
  mode?: 'lattice' | 'waveform';
  active?: boolean;
  className?: string;
}

export function OmniScene3D({ mode = 'lattice', active = true, className = '' }: OmniScene3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer | null = null;
    let rafId = 0;

    try {
      const width = Math.max(el.clientWidth, 160);
      const height = Math.max(el.clientHeight, 120);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
      camera.position.z = mode === 'waveform' ? 5.2 : 6.4;

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      el.innerHTML = '';
      el.appendChild(renderer.domElement);

      const onLost = (e: Event) => {
        e.preventDefault();
        setFallback(true);
      };
      const onRestored = () => setFallback(false);
      renderer.domElement.addEventListener('webglcontextlost', onLost);
      renderer.domElement.addEventListener('webglcontextrestored', onRestored);

      const ambient = new THREE.AmbientLight(0x10b981, 0.9);
      scene.add(ambient);
      const key = new THREE.DirectionalLight(0x6ee7b7, 2.2);
      key.position.set(4, 5, 6);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x00e887, 1.5);
      rim.position.set(-5, -3, -4);
      scene.add(rim);

      const group = new THREE.Group();
      scene.add(group);

      let ringA: THREE.Mesh | null = null;
      let ringB: THREE.Mesh | null = null;
      let bars: THREE.Mesh[] = [];

      if (mode === 'lattice') {
        const coreGeo = new THREE.IcosahedronGeometry(1.45, 1);
        const coreMat = new THREE.MeshStandardMaterial({
          color: 0x052e16,
          emissive: 0x00e887,
          emissiveIntensity: 0.25,
          roughness: 0.25,
          metalness: 0.85,
          transparent: true,
          opacity: 0.45,
        });
        const core = new THREE.Mesh(coreGeo, coreMat);
        group.add(core);

        const wireGeo = new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1.52, 1));
        const wireMat = new THREE.LineBasicMaterial({
          color: 0x00e887,
          transparent: true,
          opacity: 0.72,
        });
        group.add(new THREE.LineSegments(wireGeo, wireMat));

        const torusGeo = new THREE.TorusGeometry(2.15, 0.018, 12, 96);
        const torusMat = new THREE.MeshBasicMaterial({
          color: 0x34f5a3,
          transparent: true,
          opacity: 0.55,
        });
        ringA = new THREE.Mesh(torusGeo, torusMat);
        ringA.rotation.x = Math.PI / 2.6;
        group.add(ringA);

        const torusBGeo = new THREE.TorusGeometry(2.45, 0.012, 10, 96);
        const torusBMat = new THREE.MeshBasicMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.35,
        });
        ringB = new THREE.Mesh(torusBGeo, torusBMat);
        ringB.rotation.y = Math.PI / 3;
        ringB.rotation.x = -Math.PI / 4;
        group.add(ringB);

        // Orbiting communication node points
        const nodeCount = 90;
        const positions = new Float32Array(nodeCount * 3);
        for (let i = 0; i < nodeCount; i++) {
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          const r = 1.9 + Math.random() * 0.9;
          positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
          positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
          positions[i * 3 + 2] = r * Math.cos(phi);
        }
        const ptsGeo = new THREE.BufferGeometry();
        ptsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const ptsMat = new THREE.PointsMaterial({ color: 0x6ee7b7, size: 0.055, transparent: true, opacity: 0.85 });
        group.add(new THREE.Points(ptsGeo, ptsMat));
      } else {
        // Live 3D radial voice signal equalizer for the Three-Line Power Dialer
        const barCount = 32;
        const barGeo = new THREE.BoxGeometry(0.11, 1, 0.11);
        for (let i = 0; i < barCount; i++) {
          const angle = (i / barCount) * Math.PI * 2;
          const mat = new THREE.MeshStandardMaterial({
            color: 0x00e887,
            emissive: 0x00c472,
            emissiveIntensity: active ? 0.65 : 0.18,
            metalness: 0.6,
            roughness: 0.25,
          });
          const mesh = new THREE.Mesh(barGeo, mat);
          const r = 1.55;
          mesh.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0);
          mesh.rotation.z = angle + Math.PI / 2;
          group.add(mesh);
          bars.push(mesh);
        }

        const innerRing = new THREE.Mesh(
          new THREE.TorusGeometry(1.18, 0.025, 16, 80),
          new THREE.MeshBasicMaterial({ color: 0x34f5a3, transparent: true, opacity: active ? 0.7 : 0.28 }),
        );
        group.add(innerRing);
      }

      const handleResize = () => {
        if (!renderer || !containerRef.current) return;
        const w = Math.max(containerRef.current.clientWidth, 160);
        const h = Math.max(containerRef.current.clientHeight, 120);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      window.addEventListener('resize', handleResize);

      const clock = new THREE.Clock();
      const renderFrame = () => {
        const t = clock.getElapsedTime();
        if (mode === 'lattice') {
          group.rotation.y = t * 0.22;
          group.rotation.x = Math.sin(t * 0.25) * 0.16;
          if (ringA) ringA.rotation.z = t * 0.3;
          if (ringB) ringB.rotation.z = -t * 0.2;
        } else {
          group.rotation.z = t * (active ? 0.32 : 0.08);
          group.rotation.x = Math.sin(t * 0.5) * 0.18;
          bars.forEach((b, idx) => {
            const wave = active
              ? 0.28 + Math.abs(Math.sin(t * 4.2 + idx * 0.48)) * 0.78
              : 0.16 + Math.abs(Math.sin(t * 1.1 + idx * 0.3)) * 0.12;
            b.scale.y = wave;
          });
        }
        renderer?.render(scene, camera);
        if (!prefersReduced) {
          rafId = requestAnimationFrame(renderFrame);
        }
      };
      renderFrame();

      return () => {
        cancelAnimationFrame(rafId);
        window.removeEventListener('resize', handleResize);
        if (renderer) {
          renderer.domElement.removeEventListener('webglcontextlost', onLost);
          renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
          renderer.dispose();
        }
      };
    } catch {
      setFallback(true);
      return undefined;
    }
  }, [mode, active]);

  if (fallback) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-950/20 ${className}`}
        aria-hidden="true"
      >
        <div className="h-24 w-24 rounded-full border border-emerald-400/50 bg-emerald-500/10 shadow-[0_0_40px_rgba(0,232,135,0.2)]" />
      </div>
    );
  }

  return <div ref={containerRef} className={`w-full h-full ${className}`} aria-hidden="true" />;
}

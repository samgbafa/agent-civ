// The sea: one flat sheet at height 0. Colour, foam and glints come from the shore distance map.
import * as THREE from "../vendor/three.js";
import { WIDTH } from "../world.js";
import { EDGE, GLSL, SPAN_Y, withFog } from "./shared.js";

export function createWater(uniforms, sun) {
  const geometry = new THREE.PlaneGeometry(WIDTH, SPAN_Y).rotateX(-Math.PI / 2).translate(0, 0, EDGE + SPAN_Y / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: withFog(uniforms, { uSun: { value: sun } }),
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.)).xyz;
        vec4 mvPosition = viewMatrix * vec4(vWorld, 1.);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      ${GLSL}
      uniform vec3 uSun;
      varying vec3 vWorld;
      vec4 flow(vec2 p, float n, vec2 drift) { return texture(uPaint, p * laps(n) + uTime * drift); }
      float swell(vec2 p) {
        return flow(p, 10., vec2(.006, .004)).g + flow(p, 19., vec2(-.005, -.009)).g + .35 * flow(p, 55., vec2(.012, -.01)).g;
      }
      void main() {
        vec2 p = vWorld.xz;
        vec2 shore = texture(uShore, areaUv(p)).rg;
        float d = shore.r * 4., sea = smoothstep(.2, .5, shore.g);
        float s = swell(p);
        // Waves calm down with distance, where they would only be noise.
        vec3 n = normalize(vec3(s - swell(p + vec2(.06, 0.)), .42 + uPixel * 30., s - swell(p + vec2(0., .06))));
        vec3 eye = normalize(cameraPosition - vWorld);

        float wobble = paint(p, 8.).g - .5;
        float deep = smoothstep(.15, 2.6, d + wobble * 1.3);
        vec3 col = mix(vec3(.075, .43, .43), vec3(.035, .25, .33), smoothstep(0., .5, deep));
        col = mix(col, vec3(.018, .115, .165), smoothstep(.4, 1., deep));
        col = mix(vec3(.05, .27, .3), col, sea);
        col *= .86 + .1 * s - .9 * (n.x * .6 + n.z * .4);
        col = mix(col, vec3(.45, .66, .7), .5 * pow(1. - max(dot(n, eye), 0.), 4.));
        col *= cloudLight(p);

        // Sun: a broad sheen and small hard glints.
        float spec = max(dot(n, normalize(uSun + eye)), 0.);
        float grain = flow(p, 100., vec2(.02)).b * flow(p, 70., vec2(-.017)).b;
        col += vec3(1., .9, .68) * (.1 * pow(spec, 40.) + 1.5 * smoothstep(.42, .5, grain) * pow(spec, 90.));

        // Foam: a lapping edge and two rings rolling in.
        float tear = flow(p, 37., vec2(.004)).g;
        float ring = fract(d * 1.7 + uTime * .11 + wobble * .8);
        float foam = smoothstep(.8, .96, ring) * (1. - smoothstep(.96, 1., ring)) * (1. - smoothstep(.3, 1.15, d)) * smoothstep(.46, .62, tear);
        // No rings where opposite shores meet: there the distance stops changing.
        foam *= smoothstep(.25, .5, length(vec2(dFdx(d), dFdy(d))) / uPixel);
        foam = max(foam * .55, (1. - smoothstep(.02, .15 + .05 * sin(uTime * .9 + wobble * 20.), d)) * smoothstep(.2, .5, tear + .12));
        col = mix(col, vec3(.93, .97, .93), foam * sea * .85);

        col = overlay(remember(col, p, 1.), p, .55);
        col *= mix(.5, 1., smoothstep(.5, .68, knownAt(p)));
        gl_FragColor = vec4(col, max(foam * sea, mix(.62, 1., smoothstep(.0, .7, d))));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mistColor(gl_FragColor.rgb, p);
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 1;
  return mesh;
}

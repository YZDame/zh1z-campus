// Time-of-day atmosphere presets calibrated for Zhuhai (22.27°N) and directional sky dome shader.
import * as T from 'three';

export const TIMES = ['day', 'golden', 'twilight', 'night'];
export const TIME_LABELS = {
 day: '晴日',
 golden: '黄昏',
 twilight: '蓝调',
 night: '夜景'
};

// Map-to-Three convention: v(x, y, z) = [x, z, -y].
export const ATMOSPHERE = {
 day: {
  sunPos: [340, 715, 630],
  sunColor: 0xfff6e7,
  sunIntensity: 2.22,
  hemiSky: 0xf4faff,
  hemiGround: 0xdee6f2,
  hemiIntensity: 1.58,
  clear: 0xd2dade,
  floor: 0xa5b8b4,
  fogColor: 0xdde9ef,
  fogDensity: 0.0025,
  skyTop: [0.062, 0.354, 0.83],
  skyMid: [0.46, 0.69, 0.90],
  skyHorizon: [0.83, 0.91, 0.93],
  skyHorizonSun: [0.96, 0.95, 0.88],
  sunHaloColor: [1.0, 0.95, 0.84],
  sunHaloPower: 0.28,
  lightsOn: false,
  darkUI: false,
  waterNight: false,
  starSky: false
 },
 golden: {
  sunPos: [-780, 210, 340],
  sunColor: 0xffb86c,
  sunIntensity: 2.35,
  hemiSky: 0xffdfba,
  hemiGround: 0x8f7a85,
  hemiIntensity: 1.18,
  clear: 0xe6bfa0,
  floor: 0x9b8c7c,
  fogColor: 0xf0c79e,
  fogDensity: 0.0029,
  skyTop: [0.16, 0.30, 0.60],
  skyMid: [0.70, 0.56, 0.55],
  skyHorizon: [0.91, 0.72, 0.56],
  skyHorizonSun: [1.0, 0.76, 0.42],
  sunHaloColor: [1.0, 0.76, 0.38],
  sunHaloPower: 0.65,
  lightsOn: false,
  darkUI: false,
  waterNight: false,
  starSky: false
 },
 twilight: {
  sunPos: [-860, 95, 240],
  sunColor: 0x7da4e8,
  sunIntensity: 0.62,
  hemiSky: 0x6f96d8,
  hemiGround: 0x5c6894,
  hemiIntensity: 0.58,
  clear: 0x263b5e,
  floor: 0x4c5d78,
  fogColor: 0x354b70,
  fogDensity: 0.0031,
  skyTop: [0.035, 0.095, 0.25],
  skyMid: [0.14, 0.24, 0.45],
  skyHorizon: [0.24, 0.33, 0.52],
  skyHorizonSun: [0.82, 0.46, 0.32],
  sunHaloColor: [0.95, 0.52, 0.30],
  sunHaloPower: 0.48,
  lightsOn: true,
  darkUI: true,
  waterNight: true,
  starSky: false
 },
 night: {
  sunPos: [340, 715, 630],
  sunColor: 0x9abaff,
  sunIntensity: 0.263,
  hemiSky: 0x8cb6ff,
  hemiGround: 0x8092dc,
  hemiIntensity: 0.303,
  clear: 0x192941,
  floor: 0x435775,
  fogColor: 0x26395a,
  fogDensity: 0.00345,
  skyTop: [0.0019, 0.005, 0.021],
  skyMid: [0.012, 0.032, 0.08],
  skyHorizon: [0.026, 0.078, 0.177],
  skyHorizonSun: [0.088, 0.041, 0.022],
  sunHaloColor: [0.24, 0.44, 0.83],
  sunHaloPower: 0.0,
  lightsOn: true,
  darkUI: true,
  waterNight: true,
  starSky: true
 }
};

const daySkyVertex = `
varying vec3 dir;
void main(){
  dir=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  gl_Position.z=gl_Position.w;
}`;

const daySkyFragment = `
varying vec3 dir;
uniform vec3 uSunDir,uSkyTop,uSkyMid,uHorizon,uHorizonSun,uSunColor;
uniform float uSunPower;
void main(){
  vec3 d=normalize(dir);
  float h=clamp(d.y,0.,1.);
  vec2 dFlat=d.xz;
  float dLen=length(dFlat);
  vec2 dHor=dLen>1e-4?dFlat/dLen:vec2(0.,1.);
  vec2 sHor=normalize(uSunDir.xz+1e-5);
  float toward=max(dot(dHor,sHor),0.);
  vec3 hor=mix(uHorizon,uHorizonSun,pow(toward,3.));
  vec3 sky=h<.18
    ? mix(hor,uSkyMid,smoothstep(0.,.18,h))
    : mix(uSkyMid,uSkyTop,smoothstep(.18,.88,h));
  float away=.5-.5*dot(dHor,sHor);
  sky*=1.-.10*away*smoothstep(0.,.5,h);
  float c=max(dot(d,uSunDir),0.);
  sky+=uSunColor*uSunPower*(.22*pow(c,8.)+.42*pow(c,56.));
  sky+=uSunColor*uSunPower*smoothstep(.9991,.9996,c)*1.4;
  gl_FragColor=vec4(sky,1.);
  #include <colorspace_fragment>
}`;

export function applyDaySkyUniforms(material, preset){
 const u=material.uniforms;
 u.uSunDir.value.set(...preset.sunPos).normalize();
 u.uSkyTop.value.setRGB(...preset.skyTop);
 u.uSkyMid.value.setRGB(...preset.skyMid);
 u.uHorizon.value.setRGB(...preset.skyHorizon);
 u.uHorizonSun.value.setRGB(...preset.skyHorizonSun);
 u.uSunColor.value.setRGB(...preset.sunHaloColor);
 u.uSunPower.value=preset.sunHaloPower;
}

export function createDaySkyMaterial(){
 const p=ATMOSPHERE.day;
 const material=new T.ShaderMaterial({
  side:T.BackSide,
  depthWrite:false,
  uniforms:{
   uSunDir:{value:new T.Vector3(...p.sunPos).normalize()},
   uSkyTop:{value:new T.Color().setRGB(...p.skyTop)},
   uSkyMid:{value:new T.Color().setRGB(...p.skyMid)},
   uHorizon:{value:new T.Color().setRGB(...p.skyHorizon)},
   uHorizonSun:{value:new T.Color().setRGB(...p.skyHorizonSun)},
   uSunColor:{value:new T.Color().setRGB(...p.sunHaloColor)},
   uSunPower:{value:p.sunHaloPower}
  },
  vertexShader:daySkyVertex,
  fragmentShader:daySkyFragment
 });
 applyDaySkyUniforms(material,p);
 return material;
}

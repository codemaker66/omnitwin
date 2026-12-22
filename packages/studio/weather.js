// Clear-sky horizontal irradiance (Haurwitz), W/m². The tone curve below
// models eye adaptation. This is a daylight preview, not a lux meter.
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t)}
const mix=(a,b,t)=>a+(b-a)*t
const skies={clear:[.06,0,0,.035],broken:[.43,0,0,.17],grey:[.86,0,0,.33],rain:[.94,.84,0,.62],snow:[.93,0,.76,.69],mist:[.65,0,0,.98]}
export const skyKey=value=>typeof value==='string'&&Object.hasOwn(skies,value)?value:'clear'
export function illumination(s,choice='clear'){
 const cosZ=Math.max(0,s.direction[1])
 const ghi=cosZ>0?1098*cosZ*Math.exp(-.059/cosZ):0
 const alt=s.geometric
 const day=smooth(-7,5,alt)
 const bright=day*(.26+.74*Math.pow(ghi/930,.37))
 const amber=smooth(-5,1,alt)*(1-smooth(2,15,alt))
 const night=1-smooth(-7,3,alt)
 const moon=s.moon.illuminated*smooth(-1,24,s.moon.trueAltitude)*night
 const sun=smooth(-.833,1,alt)*(.35+.65*Math.exp(-.128/Math.max(.01,cosZ)))
 const direction=alt>-.833?s.direction:s.moon.direction
 const beam=alt>-.833?[sun*(1+.36*amber),sun*mix(.94,.48,amber),sun*mix(.76,.145,amber)]:[moon*.08,moon*.12,moon*.24]
 const climate=skies[skyKey(choice)]
 const attenuation=Math.max(0,1-1.1*(climate[0]-.06)-.17*climate[3])
 return {ghi,day,climate,solarDir:s.direction,bright:bright*(1-.32*climate[0]-.07*climate[3]),amber:amber*attenuation,night,moon:moon*attenuation,direction,beam:beam.map(c=>c*attenuation),alt,source:s.geometric>-.833?s:s.moon}
}
export function backdrop(s,building){
 const shade=(base,gold,dark)=>'rgb('+base.map((c,i)=>Math.round(mix(mix(c,gold[i],s.amber),dark[i],s.night))).join(',')+')'
 return building?
 [shade([81,97,90],[114,89,60],[39,54,68]),shade([37,63,57],[66,55,41],[17,33,44]),shade([9,31,26],[36,29,24],[6,15,24])]:
 [shade([255,247,232],[255,221,164],[55,69,88]),shade([239,223,200],[226,174,124],[28,40,58]),shade([201,179,153],[167,116,89],[10,20,34])]
}

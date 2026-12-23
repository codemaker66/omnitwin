import * as T from './vendor/three.module.js'

// The panes and the paving share the same pairwise occupancy, colour and
// per-sash variation. Keep the packed wall seed on the same 10-bit grid.
export const shopGLSL=`
float blockHash(vec3 p){
  p=fract(p*vec3(.1031,.103,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
vec3 shopKelvin(float k){return mix(vec3(1.88,.622,.138),vec3(1.43,.77,.316),k);}
float shopOutput(float key){return .49+.36*key;}
`

export function shopInputs(shops){
  if(!shops?.rows.length)return {declarations:'',code:'',uniforms:{}}
  const {rows,...controls}=shops
  const uniforms={
    ...controls,
    shopRun:{value:rows.map(({w})=>new T.Vector4(w.x,w.z,w.len/w.bays,w.bays))},
    shopShape:{value:rows.map(({w,style})=>new T.Vector4(w.pitch,w.datum,style,Math.round(w.seed*1023)/1023))},
    shopBox:{value:rows.map(({box})=>new T.Vector4(...box))},
    shopDrop:{value:new Float32Array(rows.map(r=>r.drop))}
  }
  return {uniforms,declarations:'#define SHOP_ROWS '+rows.length+'\n'+shopGLSL+shopPaving,code:shopReceiver}
}

const shopPaving=`
uniform vec4 shopRun[SHOP_ROWS],shopShape[SHOP_ROWS],shopBox[SHOP_ROWS];
uniform float shopDrop[SHOP_ROWS];
uniform vec2 cityDir;
uniform float level,districtWindows,bayContrast;

// A vertical diffuse emitter seen from a horizontal flag. Integrate
// d*y/(d*d+x*x+y*y)^2 in height, then use three Gauss points across
// the aperture. All distances here are metres, independent of the eye.
float windowStrip(float x,float width,float near2,float far2){
  vec3 at=x+vec3(-.77459667,0.,.77459667)*width;
  vec3 xx=at*at;
  return width*dot(1./(xx+near2)-1./(xx+far2),vec3(5.,8.,5.)/18.);
}
vec3 windowPaving(vec3 p,vec3 ray,vec3 stone,float wet,float snowCover){
  vec3 result=vec3(0.);
  for(int row=0;row<SHOP_ROWS;row++){
    vec4 run=shopRun[row];
    float d=run.y-p.z;
    float u=(run.x-p.x)/run.z;
    if(d<=0. || d>=7. || u<=-1. || u>=run.w+1.)continue;
    vec4 shape=shopShape[row];
    float drop=(1.-blockScale(shopBox[row],cityDir,level))*shopDrop[row];
    float base=shape.y-p.y-drop;
    float span=shape.x;
    if(base+.85*span<=0.)continue;
    bool screen=shape.z==2.,hotel=shape.z==1.,arch=shape.z==0.&&shape.w>.45;
    float edge=(1.-smoothstep(3.2,6.85,d))*(1.-smoothstep(.04,.81*span,drop));
    if(edge<=0.)continue;
    for(int j=-1;j<=1;j++){
      float bay=floor(u)+float(j);
      if(bay<0.||bay>=run.w)continue;
      bool lobby=hotel&&bay>=6.;
      float off=(u-bay-.5)*run.z;
      float halfPane=((screen?.309:hotel?(lobby?.438:.434):arch?.298:.357)-.023)*run.z;
      // Split the wide lobby integral at the centre, without a pier.
      if(lobby){
        halfPane=.415*run.z;
        off=(u-7.+(bay==6.?1.:-1.)*.415)*run.z;
      }
      float inset=(lobby?.096:.083)*run.z;
      float dist=d+inset;
      float kick=screen?.185:hotel?(lobby?.035:.157):mod(bay,3.)==1.?.103:.213;
      float sill=max(0.,base+kick*span);
      float low=max(sill+.014*span,sill*dist/max(d,.001));
      float high=base+((screen?.847:lobby?.715:.822)-.014)*span;
      // A raised sill masks the foot of the light. Arched heads lose
      // the corners above the fanlight. Fade lateral spill at piers.
      if(arch)high-=.147*span*mix(.28,.72,smoothstep(halfPane,halfPane+.8,abs(off)));
      if(low>=high)continue;
      float side=1.-smoothstep(halfPane-.045,halfPane+.095+.36*d,abs(off));
      float reveal=mix(.105+.895*side,1.,smoothstep(.55,3.17,d));
      if(lobby)reveal=1.-.89*(1.-smoothstep(.55,3.17,d))*
          smoothstep(2.*halfPane-.045,2.*halfPane+.095+.36*d,abs(u-7.)*run.z);
      float weight=edge*(1.-smoothstep(1.09,1.5,abs(u-bay-.5)));
      float key=blockHash(vec3(floor(bay*.5),0.,shape.w*37.91));
      float variation=blockHash(vec3(lobby?6.:bay,0.,shape.w*7.63));
      vec3 lamp=shopKelvin(key)*(shopOutput(key)+.026)*(.79+.43*variation);
      float d2=dist*dist;
      float flux=windowStrip(off,halfPane,d2+low*low,d2+high*high);
      if(screen){
        // The lower green screen transmits less than the tall fanlight.
        float divider=clamp(base+.428*span,low,high);
        flux-=.46*windowStrip(off,halfPane,d2+low*low,d2+divider*divider);
      }
      // Stronger near-field transmission at the clear display lights.
      float diffuse=dist*flux*reveal*(screen?1.91:hotel?.72:1.58);
      float pane=screen?.88+.19*variation:hotel?.74+.39*variation:.88+.19*key;
      float body=diffuse*pane*(1.-.42*smoothstep(1.2,3.9,d));
      // Only the reflection moves with the eye. Intersect rain-softened
      // mirror rays with the same run, including the stall riser.
      float glint=0.;
      if(wet>.001 && ray.z>.025){
        vec2 hit=vec2(-off,0.)+ray.xy*(dist/ray.z);
        vec2 miss=max(vec2(abs(hit.x)-halfPane,max(low-hit.y,hit.y-high)),vec2(0.));
        vec2 spread=miss/(.19+.116*d);
        float lobe=1./(1.+dot(spread,spread));
        glint=.114*wet*smoothstep(.025,.22,ray.z)*mix(.57,1.,reveal)*lobe;
        glint*=1.-.46*smoothstep(2.85,5.6,d);
      }
      result+=weight*lamp*(stone*body+glint*(1.-snowCover));
    }
  }
  return result;
}
`

const shopReceiver=`
// Glassford Street shop windows. This is incident light on the existing
// flags, after the cold street grade but before atmospheric extinction.
if(streetPost<.5 && airPoint.z< -7. && airPoint.z> -17. && abs(airPoint.x)<58. && abs(airPoint.x)>12.){
  float lit=blocksOn*streetsOn*districtWindows*bayContrast*(.014+.97*airTime.z+.123*airTime.y);
  lit*=streetTiming>0.?smoothstep(5.65,6.28,streetTiming):1.;
  if(lit>.0){
    vec3 reflected=reflect(toAir,normalize(mix(vec3(0.,1.,0.),planeN,.105+.19*rain)));
    vec3 flags=diffuseColor.rgb*vec3(1.,.936,.82)*(1.-.56*snow)*clamp(.985+.09*chip+.056*gravel-.135*joint,.7,1.09);
    float receive=smoothstep(.27,.78,outsideN.y)*(1.-.57*iron)*(1.-.46*asphalt);
    outgoingLight+=lit*receive*windowPaving(airPoint,reflected,flags,rain*(.37+.63*puddle)*(1.-foot)*(.95-.36*joint-.19*asphalt),snow);
  }
}
`

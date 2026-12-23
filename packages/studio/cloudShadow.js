// Geometric modulation of an already weather-adjusted solar beam. The field
// follows the low cloud layer in nightGlass.js. The camera and the exploded
// mounting height are deliberately absent. Positions use survey metres.
export const cloudShadowGLSL=`
float deckHash(vec2 p){
 vec3 a=fract(p.xyx*vec3(.1031,.103,.0973));
 a+=dot(a,a.yzx+33.33);
 return fract((a.x+a.y)*a.z);
}
float deckNoise(vec2 p){
 vec2 a=floor(p),v=fract(p);
 v=v*v*(3.-2.*v);
 return mix(mix(deckHash(a),deckHash(a+vec2(1.,0.)),v.x),
            mix(deckHash(a+vec2(0.,1.)),deckHash(a+vec2(1.)),v.x),v.y);
}
vec2 deckRay(vec3 d,float seconds){
 float up=.5*(d.y+sqrt(d.y*d.y+.0012));
 return d.xz*(2.4/(.19+up))+seconds*vec2(.021,-.008);
}
float deckColumn(vec2 p,float seconds){
 mat2 spin=mat2(1.61,1.27,-1.27,1.61);
 vec2 a=spin*p+vec2(9.,.01*seconds);
 vec2 b=spin*a+vec2(3.7,2.);
 float cirrus=deckNoise(p*vec2(.6,3.1)+seconds*vec2(.013,.009));
 return .55*deckNoise(p)+.27*deckNoise(a)+.13*deckNoise(b)+.05*deckNoise(spin*b)+.079*cirrus;
}
float cloudVisibility(vec3 p,vec3 sun,vec4 weather,float seconds){
 float cover=weather.x;
 // During full cloud, mist or darkness the atmosphere already suppresses
 // the direct source. Preserve clear-sky and moonlight levels exactly.
 float weight=smoothstep(.08,.4,cover)*(1.-smoothstep(.48,.84,cover))*
              smoothstep(.016,.19,sun.y)*(1.-smoothstep(.48,.95,weather.w));
 if(weight<.0001)return 1.;
 // Back-project to the datum first, so all samples on one solar ray share
 // the same transmittance. A 240 m texture cell gives ~5.4 m/s advection.
 vec2 ref=p.xz-p.y*sun.xz/max(.016,sun.y);
 float column=deckColumn(deckRay(sun,seconds)+ref/240.,seconds);
 float pen=.17+.065*(1.-sun.y);
 float centre=.93-.82*cover;
 float cloudy=smoothstep(centre-pen,centre+pen,column);
 // The weather preset supplies mean beam attenuation. Return the ratio to
 // that mean, allowing brighter gaps while keeping clear sky the upper bound.
 return 1.+weight*(.46-cloudy)*.72;
}
`

// Material labels match atelier.classes. Perceptual roughness and index
// of refraction are appearance estimates, not measurements of the venue.
export const lustreGLSL=`
float surfaceGloss(float kind,float wear){
 if(kind==20.)return .263;                       // rubbed shellac
 if(kind==21.)return .216;                       // polished door furniture
 if(kind==15.)return .084;                       // cut glass
 if(kind==16.)return .179;                       // silver
 if(kind==3.)return .225;                        // gilding
 if(kind==6.)return .174;                        // glazing
 if(kind==8.)return .215;                        // glazed porcelain
 if(kind==9.)return .358;                        // patinated metal
 if(kind==11.)return clamp(.343+wear*.48,.246,.645);
 if(kind==12.)return .365;
 if(kind==14.)return .442;                       // mosaic
 if(kind==1.||kind==2.)return .361;              // stained joinery
 return .74;
}

// Half a square pixel in either direction has a variance of 1/12.
// Project the footprint through the Jacobian of the smooth normal.
// A round highlight (two curvatures) needs more broadening than the
// line reflected in a spindle with the same total change in normal.
// Feed interpolated geometric normals, never second derivatives of bump.
float resolveRoughness(float roughness,float kind,vec3 smoothNormal,vec3 localPos,float wear){
 vec3 u=dFdx(smoothNormal),v=dFdy(smoothNormal);
 vec3 dx=dFdx(localPos),dy=dFdy(localPos);
 float distanceSquared=max(dot(dx,dx),dot(dy,dy));
 float area=length(cross(u,v));
 float energy=dot(u,u)+dot(v,v);
 float spread=(.65*energy+2.35*area)*(1./12.);
 float r=roughness;
 // Once the engraved edges, wear and turned facets approach one pixel,
 // suppress isolated pinpricks while retaining the broad source shape.
 if(kind==15.||kind==16.||kind==3.||kind==21.){
   float fine=smoothstep(.000001,.000144,distanceSquared);
   r=mix(r,max(r,kind==15.?.162:kind==16.?.204:.244),fine);
 }else if(kind==11.){
   float unresolved=smoothstep(.000006,.00025,distanceSquared);
   r=mix(r,max(r,.333),unresolved*(.62-.28*clamp(wear,-.45,.75)));
 }
 // GGX uses alpha = r². Combine slope variance in alpha² space,
 // limiting the correction on degenerate or subpixel triangles.
 float alpha=r*r;
 return min(1.,sqrt(sqrt(alpha*alpha+min(.135,spread))));
}

float lustreDielectric(float kind){
 // Normal-incidence return ((ior-1)/(ior+1))². Approximate clear
 // crystal, soda-lime glazing, porcelain glaze and a varnish film.
 if(kind==15.)return .050;
 if(kind==6.)return .0426;
 if(kind==8.)return .044;
 if(kind==11.||kind==12.||kind==1.||kind==2.)return .0387;
 return .04;
}

// For a manually sampled reflection only. The standard direct and
// environment lobes already evaluate Fresnel including metallic tint.
vec3 lustreFresnel(vec3 f0,float noV,float perceptualRoughness){
 float edge=1.-clamp(noV,0.,1.);
 float sq=edge*edge;
 vec3 base=clamp(f0,0.,1.);
 return mix(base,max(base,vec3(1.-clamp(perceptualRoughness,0.,1.))),sq*sq*edge);
}
`

// Use this in place of the single lights_physical_fragment include on
// room skins. Keep Three's BRDF and update the same roughness used by the
// practical lights. Do not add the native geometry filter a second time.
export const lustrePhysical=`
 if(k==3.){
   // Keep the warm albedo. Darker aged recesses are less polished than
   // the bright metal of raised mouldings and rolled charger rims.
   roughnessFactor+=.067*(1.-smoothstep(.14,.56,diffuseColor.g));
 }
 roughnessFactor=resolveRoughness(roughnessFactor,k,nonPerturbedNormal,q,wear);
 #include <lights_physical_fragment>
 material.roughness=roughnessFactor;
 material.specularColor=vec3(lustreDielectric(k));
 material.specularColorBlended=mix(material.specularColor,diffuseColor.rgb,metalnessFactor);
`

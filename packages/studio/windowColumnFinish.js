// The six painted columns stand inside the deep reveals, behind the aperture
// plane used for room illumination. Use the corresponding pane's sky and
// curtain here, without moving that plane for other surfaces.
export const columnGLSL=`
int paintedBay(float k){
  if(zone!=1.||k!=4.||lampWall.y>-.5||q.y<.914||q.y>3.82||q.z> -5.3)return -1;
  int bay=q.x< -5.?0:q.x>5.?4:2;
  float across=abs(q.x-panePosition[bay].x);
  if(across<.36||across>1.18||q.z<(bay==2?-5.84:-6.17))return -1;
  return bay;
}
// Two oblique projections of the same fine stipple. No azimuth seam or
// stretching along the sides of a round shaft, even at grazing incidence.
vec2 eggshell(vec3 p){
  vec2 a=vec2(p.x+.57*p.z,p.y-.26*p.z);
  vec2 b=vec2(p.z-.62*p.x,p.y+.23*p.x);
  float stipple=fibreSample(a*2.66).b+fibreSample(b*3.51).r-1.;
  float wash=fibreSample(a*.126).r+fibreSample(b*.158).g-1.;
  return vec2(1.+.027*stipple+.017*wash,.000065*stipple+.00012*wash);
}
`
export const columnSurface=height=>`
 int columnBay=paintedBay(k);
 if(columnBay>=0){
   vec2 finish=eggshell(q);
   diffuseColor.rgb*=finish.x;
   ${height}+=finish.y;
 }
`
export const columnLight=power=>`
 if(columnBay>=0){
   vec3 N=inverseTransformDirection(normal,viewMatrix);
   vec3 V=inverseTransformDirection(normalize(vViewPosition),viewMatrix);
   float lift=openings[columnBay];
   float side=sign(q.x-panePosition[columnBay].x);
   float height=q.y-.915;
   float veil=1.-.67*smoothstep(.82,2.71,height);
   float foot=.32+.68*smoothstep(.0,.043,height);
   float face=max(0.,N.z);
   float up=max(0.,N.y);
   // Sky wraps the sides, with a wider source on the sash side. The
   // room-facing arc sees the warm return from damask and the timber seat.
   float wrap=max(0.,1.-.89*face-.13*side*N.x+.39*N.y);
   float light=(1.-.94*evening)*lift*veil*foot*(.63+.70*skyView[columnBay]);
   vec3 sky=skyRadiance*vec3(1.06,1.065,1.05);
   vec3 tint=vec3(1.,.68,.236);
   vec3 seat=tint*(.15+.113*exp(-height*2.15)+.32*face);
   float daylight=sunLevel*light;
   vec3 fill=sky*(wrap*wrap*1.55+.12*up)*light+seat*daylight;
   fill+=vec3(1.,.815,.59)*${power}*(.094+.143*face+.14*up)*veil*foot;
   float occlusion=(.24+.76*contact)*(1.-.41*max(0.,-N.y));
   reflectedLight.indirectDiffuse+=diffuseColor.rgb*fill*occlusion;
   // Broad eggshell sheen moves with the eye. Keep the dark fillets and
   // the warm core between the two reflected strips of glass.
   vec3 R=reflect(-V,N);
   float rim=1.-clamp(dot(V,N),0.,1.);
   float reflection=smoothstep(.03,.92,-R.z+.32*R.y);
   float sheen=.052+.33*rim*rim;
   reflectedLight.indirectSpecular+=sky*reflection*sheen*light*occlusion;
 }
`


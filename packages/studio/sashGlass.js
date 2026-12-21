// Exterior-only analytic glazing. The principal floor uses the five window
// axes and tie-back profile from craft/windows.js, with two depths for the
// front wall and the gathered curtain. The distant, linked studies also
// draw this material without loading the Grand Hall meshes. Distances in m.
export const glass=`
 if(airPoint.z < -4.6 && planeN.z < -.52){
   vec2 xy=airPoint.xy;
   float height=xy.y, signedX=xy.x+.025, x=abs(signedX);
   float sunlit=airTime.x*(1.-.33*airWeather.x);
   float dark=airTime.z;
   float dusk=dark+.24*airTime.y;
   bool ground=height<.55;
   bool attic=height>7.2;
   bool hall=!ground&&!attic&&x<11.;
   bool arch=hall&&(x<2.||x>7.);
   bool fan=arch&&height>3.804;
   bool square=x>11.&&height>4.;
   float axis=x<2.?0.:x<7.?(attic?4.914:4.887):x<11.?9.008:13.419;
   float localX=signedX-sign(signedX)*axis;
   float dx=abs(localX);
   float spring=3.804;
   float head=arch?5.274:square?5.558:attic?(axis>7.?9.051:8.528):x>11.?3.128:3.318;
   float halfSpan=arch?1.47:square?.459:attic?(axis>7.?1.264:.54):x>11.?.513:.567;
   float low=arch?.957:square?4.748:attic?(axis>7.?7.892:7.718):x>11.?1.022:1.05;
   float jamb=halfSpan-length(vec2(dx,arch?max(.0,height-spring):.0));
   float lintel=arch?jamb:head-height;
   // A putty bevel at each actual rail. The smaller round openings
   // and narrow lights have their own meeting rails and widths.
   float first=x>11.?.162:arch?.178:attic&&axis>7.?.181:.189;
   float bar=abs(dx-first);
   if(arch)bar=min(min(bar,abs(dx-.562)),min(abs(dx-.942),abs(dx-1.265)));
   if(attic&&axis>7.)bar=min(bar,abs(dx-.530));
   float grid=hall&&!arch?1.59:1.536;
   float mid=square?5.153:attic?(axis>7.?8.471:8.15):hall&&!arch?2.157:2.076;
   float row=height>mid?1.:0.;
   float rail=abs(height-mid);
   if(!square&&!attic){
     // The two sashes are slightly staggered at their meeting rail.
     float upper=hall&&!arch?2.724:2.616;
     row+=step(upper,height)-step(height,grid);
     rail=min(rail,min(abs(height-grid),abs(height-upper)));
     if(arch){
       row+=step(3.156,height);
       rail=min(rail,abs(height-3.156));
     }
   }
   float sash=min(bar,rail);
   float col=step(first,dx);
   if(arch)col+=step(.562,dx)+step(.942,dx)+step(1.265,dx);
   if(attic&&axis>7.)col+=step(.530,dx);
   if(ground){
     col=step(.179,dx)+step(.56,dx)+step(.94,dx)+step(1.265,dx);
     row=floor((height-grid)/.54);
   }
   col*=sign(localX);
   if(fan){
     // Use the nine radial lights and both pierced rings. A rectangular
     // cell boundary in the fan would split the reflection in mid-pane.
     float radius=length(vec2(localX,height-spring));
     float sector=atan(localX,height-spring)*(9./3.14159265);
     row=4.+step(.682,radius)+step(.8,radius);
     col=floor(sector+.5);
     float spoke=abs(fract(sector)-.5)*radius*.349;
     sash=min(height-spring,abs(abs(radius-.741)-.059));
     if(radius>.8)sash=min(sash,spoke);
     else if(radius<.682){
       col=floor(sector/3.+.5);
       sash=min(sash,abs(radius-.176));
     }
   }
   vec2 pixel=max(fwidth(xy),vec2(.001));
   float falloff=max(pixel.x,pixel.y);
   float fine=1.-smoothstep(.028,.153,falloff);
   float contact=.49*exp(-max(.0,jamb)*12.)+.37*exp(-max(.0,lintel)*5.);
   contact+=.23*exp(-max(.0,height-low)*27.);
   float railShade=exp(-max(.0,sash-.015)*42.)*fine;
   float reveal=ground?frameLight(xy):clamp(1.-contact-.38*railShade,.18,1.);

   // Reflect the shared street field. A small, fixed tilt in each
   // handmade light breaks reflected edges at its lead, never in motion.
   vec2 cell=vec2(11.*axis*sign(signedX)+col,row);
   float pitch=airHash(cell);
   float roll=airHash(cell+vec2(4.21,17.5));
   vec2 wave=vec2(sin(7.*xy.y+3.8*xy.x),sin(5.*xy.x-9.*xy.y));
   vec2 wobble=((vec2(pitch,roll)-.5)*.019+wave*.0032)*fine;
   // A small crown on each sheet catches the light over the putty.
   // Taper distortion at the arris to avoid inflating texture gradients.
   if(!ground)wobble*=.72+.28*smoothstep(.0,.047,sash);
   vec3 ray=normalize(reflectDir+vec3(wobble,.0));
   vec3 street=streetReturn(airPoint,ray,clouds);
   float value=dot(street,vec3(.2126,.7152,.0722));
   // Increase contrast in the opposite elevation, retaining the
   // cool reflected street below, which lies in the Hall's own shadow.
   street*=mix(vec3(.41,.55,.76),vec3(1.14,1.12,1.08),smoothstep(.04,.32,value));
   street*=mix(vec3(.94,1.,1.1),vec3(1.56,.94,.59),airTime.y);
   // The bow in each small pane does not resolve at district scale.
   // Let the street image and the reflected energy both converge to
   // the smooth sheet as the glazing bars vanish.
   float lamina=(.99+fine*.16*(pitch-.5))*(.79+.21*sunlit);
   // Integration across both faces of the drawn glass, with the
   // steeper Fresnel return matching the angled door leaves.
   float glaze=clamp(.078+1.22*fresnel,0.,.94);
   vec3 reflected=street*glaze*lamina*(1.-.90*dark);
   // Only the recessed edge sees the limestone returns instead of
   // the street. Their projected width changes with viewing elevation.
   vec2 slope=toAir.xy/max(.18,toAir.z);
   // Diffuse daylight survives a cloud deck. Only the directional term
   // falls away as the solar disc is covered or moves behind the hall.
   float daylight=airTime.x*(1.+.22*airWeather.x);
   float beam=airTime.x*max(.0,-airSolar.z)*smoothstep(.0,.13,airSolar.y)
     *(1.-smoothstep(.07,.87,airWeather.x));
   vec3 solarTint=mix(vec3(1.,.87,.68),vec3(1.,.51,.17),airTime.y);
   float recess=arch?.408:attic?.145:x>11.?.21:.136;
   if(!ground){
     // The sky is only visible above the opposite roof, or along an
     // open street end. Reuse the live cloud field from the sky pass.
     vec2 sight=xy+ray.xy*((airPoint.z+24.88)/max(.18,-ray.z));
     float roof=mix(14.4,7.1,1.-smoothstep(1.6,4.7,abs(sight.x)));
     float skyView=max(smoothstep(roof-.6,roof+.7,sight.y),
       smoothstep(31.,39.,abs(sight.x))*smoothstep(.005,.18,ray.y));
     vec3 bank=street*mix(vec3(1.06,1.06,1.025),vec3(.97,1.,1.062),airWeather.x);
     // The facing bank gets direct sun when the Hall lies in shade.
     bank*=.85+.36*daylight+.57*max(.0,airSolar.z)*(1.-airWeather.x);
     vec3 environment=mix(bank,clouds,skyView);
     // The rough component integrates the bright upper hemisphere.
     // Grazing reflections take more of the bank and less of this veil.
     float skyShare=smoothstep(-.38,.12,ray.y);
     vec3 shade=vec3(.013,.025,.041)*(.22+1.31*skyShare)*(1.-glaze);
     float polish=1.+fine*(pitch-.5)*.29;
     environment*=polish;
     reflected=glaze*lamina*environment*(1.-.89*dark);
     reflected+=shade*(daylight+.17*dark)*(1.+fine*(roll-.5)*.51);
     // The narrow bars also appear in the glass behind them. Project
     // those bars onto the *opposite* side from the visible timber.
     if(arch&&!fan){
       vec2 bars=vec2(localX,height)+slope*.064;
       float y=abs(fract((min(3.426,bars.y)-1.536)/.54+.5)-.5)*.54;
       float width=min(min(abs(abs(bars.x)-.178),abs(abs(bars.x)-.562)),y);
       float edge=1.-smoothstep(.006,.015+.5*falloff,width);
       reflected+=vec3(.063,.061,.052)*daylight*edge*min(1.,.021/falloff);
     }
     vec2 cut=vec2(localX,height)+ray.xy/max(.18,-ray.z)*recess;
     float side=halfSpan-length(vec2(cut.x,arch?max(.0,cut.y-spring):.0));
     float edgeDist=min(min(side,head-cut.y),cut.y-low);
     float rim=1.-smoothstep(-.021-falloff,.02+falloff,edgeDist);
     // The two stone shafts stand ahead of the main Venetian lights.
     // Their reflection shifts opposite the cloth as the camera arcs.
     if(arch){
       vec2 shaft=vec2(localX,height)+slope*.264;
       rim=max(rim,(1.-smoothstep(.095-falloff,.121+falloff,abs(abs(shaft.x)-.752)))
         *(1.-smoothstep(3.21,3.28,shaft.y)));
     }
     vec3 lip=mix(vec3(.112,.094,.076),vec3(.46,.395,.30),1.-smoothstep(low,low+.20,cut.y));
     reflected=mix(reflected,lip*glaze*(daylight+.54*dusk),.75*rim);
   }
   vec3 gold=vec3(1.,.508,.178);
   vec3 under=vec3(.003,.005,.008);
   if(hall){
     // Trace to a box fitted to the hall, including the illuminated
     // frieze and the timber dado. The view turns from back to return
     // to floor continuously as the camera orbits.
     vec3 walls=vec3(10.565-sign(toAir.x)*xy.x,toAir.y>.0?6.70-height:height,5.295-airPoint.z);
     vec3 run=walls/max(abs(toAir),vec3(.0001));
     float depth=min(min(run.x,run.y),run.z);
     vec3 pt=airPoint+toAir*depth;
     float vertical=smoothstep(.0,.17+falloff,min(pt.y,6.70-pt.y));
     vec2 d=vec2(abs(pt.x)-6.65,abs(pt.z)-2.66);
     float pool=.21+1.24*exp(-.35*dot(d,d))+1.71*exp(-.32*dot(pt.xz,pt.xz));
     float plaster=smoothstep(1.54,1.58,pt.y);
     float frieze=exp(-abs(pt.y-4.25)*3.8);
     float panel=abs(fract((run.x<run.z?pt.z:pt.x)*1.19)-.5);
     float panels=.67+.33*smoothstep(.0,.07+.42*falloff,panel);
     float lampLevel=.2*(hallBulb[0]+hallBulb[1]+hallBulb[2]+hallBulb[3]+hallBulb[4]);
     vec3 oak=vec3(.112,.047,.018)*panels;
     float ret=run.x<run.z?pt.z:pt.x;
     float trimStrip=exp(-19.*abs(pt.y-1.54))+.64*exp(-15.*abs(pt.y-4.19));
     float flash=exp(-.58*pow(abs(fract(ret*.215)*4.65-2.33),2.));
     vec3 plasterLight=mix(oak,vec3(.32,.295,.225),plaster)*(.32+.45*frieze+.32*flash);
     plasterLight+=vec3(.39,.26,.15)*trimStrip;
     vec3 wall=mix(vec3(.23,.15,.094)*pool+vec3(.16,.15,.13)*step(5.,pt.y),plasterLight,vertical);
     // Broad diffuse pools on the floor and dado come from the nearest
     // window, with light from the back wall fading into the corners.
     float nearBay=min(abs(pt.x),min(abs(abs(pt.x)-4.887),abs(abs(pt.x)-9.008)));
     float bounce=.52+exp(-nearBay*nearBay*.74)*(.68+.57*(1.-smoothstep(-5.,4.,pt.z)));
     float corner=smoothstep(.0,.62,10.565-abs(pt.x))+smoothstep(.0,.62,5.295-abs(pt.z));
     bounce*=.65+.35*min(1.,corner);
     // The veneer is glossier than the plaster. Through a low pane
     // the window light stretches along the floor towards the viewer.
     float floorLight=(1.-vertical)*(1.-step(3.,pt.y))*smoothstep(-.46,-.04,toAir.y);
     float streak=exp(-nearBay*nearBay*2.45)*(.28+.72*(1.-smoothstep(-2.,5.,pt.z)));
     vec3 shine=vec3(.084,.089,.092)*daylight+gold*.12*lampLevel*dusk;
     wall+=vec3(.083,.051,.031)*panels*(1.-plaster)*vertical;
     under+=floorLight*streak*shine;
     under+=wall*(vec3(.186,.193,.192)*daylight*bounce+gold*lampLevel*(.059+.82*dusk));
     under+=gold*frieze*lampLevel*(.009+.15*dusk);

     // Project scan 039 onto the actual opposite walls and floor.
     // The camera was on the room side of the middle reveal, looking
     // towards the clock. Remove the five suspended fittings from
     // that shell before intersecting them at their own depths below.
     vec3 fromScan=pt-vec3(-.021,1.519,-4.69);
     vec2 atlasUV=vec2(.5057-atan(fromScan.x,max(.008,fromScan.z))*.31830989,
         .5+atan(fromScan.y,max(.001,length(fromScan.xz)))*.31830989);
     float footprint=max(max(length(dFdx(atlasUV)),length(dFdy(atlasUV))),.00036);
     float roomMip=clamp(log2(2048.*footprint)-.30,.0,7.);
     float columnU=abs(atlasUV.x-.506);
     float pendant=(1.-smoothstep(.052,.081,columnU))*smoothstep(.641,.677,atlasUV.y);
     float others=min(abs(columnU-.237),abs(columnU-.414));
     float occluded=max(pendant, (1.-smoothstep(.017,.038,others))*smoothstep(.55,.61,atlasUV.y));
     // On the far side the frieze, wall linen and pendant colour
     // track the circuit levels rather than the brightness of the scan.
     vec3 inside=textureLod(hallLining,clamp(atlasUV,.004,.996),roomMip).rgb;
     vec3 activeLight=mix(vec3(.178,.207,.245),vec3(.093,.081,.057),1.-bounce*.48);
     vec3 roomGlow=inside*(.46+.39*smoothstep(.1,2.55,pt.y))*(daylight*activeLight+vec3(1.,.763,.482)*lampLevel*(.089+.94*dusk));
     float edgeTrust=smoothstep(.0,.53,fromScan.z)*(1.-smoothstep(.046,.171,falloff));
     float lightBand=exp(-abs(pt.y-4.15)*5.);
     under=mix(under,roomGlow+gold*.028*lightBand*lampLevel,.96*edgeTrust*(1.-occluded));


     // Project through to the curtain plane. At the head the two leaves
     // meet. Lower down they pull back to the actual waist then flare.
     int bay=int(2.+sign(signedX)*(axis>7.?2.:axis>1.?1.:0.));
     float opening=clamp(hallDrape[bay],.0,1.);
     float clothDepth=arch?(axis>7.?(signedX>0.?.481:.530):.497):.146;
     vec2 cloth=vec2(localX,height)+slope*clothDepth;
     float knot=arch?1.37:1.315;
     float radius=arch?1.326:.596;
     float top=arch?5.11:3.25;
     float progress=clamp((top-cloth.y)/(top-knot),.0,1.);
     float below=clamp((knot-cloth.y)/(knot-.92),.0,1.);
     float spread=progress*(.78+.22*progress);
     float gap=mix(-.018,sqrt(spread)*spread*.30+sqrt(max(.0,spread))*(arch?.865:.25)-.098*below*below,opening);
     float trim=abs(cloth.x)-gap;
     float border=.008+.52*falloff;
     float drawn=smoothstep(-border,border,trim);
     float drapeU=clamp(trim/max(.045,radius-gap),.0,1.);
     float folds=(arch?11.:6.)/max(.045,radius-gap);
     float phase=6.2831853*(folds*trim+.143*sin(13.*drapeU+axis-1.8*progress)+.07*sin(drapeU*19.+progress*3.4));
     float resolved=folds*falloff;
     float weave=(.24*cos(phase)+.095*cos(.47*phase))*(1.-smoothstep(.20,.74,resolved));
     weave-=.067*cos(2.*phase)*(1.-smoothstep(.10,.37,resolved));
     float hemCurve=trim+.018*sin(phase*.45+.3*cloth.y)+.006*sin(39.*cloth.y);
     float pleat=cos(phase*.538+sin(phase*.366+.4*localX)*.74);
     float embroidery=.053*cos(117.*hemCurve+9.*cloth.y)*fine;
     float foldLight=(.72+weave+.22*pleat+.27*exp(-16.*abs(trim))+embroidery)*(.96-.29*drapeU);
     // On the room side, daylight through the masonry is limited by
     // the arch itself. Keep its soft occlusion across the swags.
     float shadeDepth=min(jamb,lintel);
     foldLight*=.63+.37*smoothstep(.0,.41,shadeDepth);
     float tie=opening*exp(-32.*abs(cloth.y-knot-.10*drapeU));
     float shade=.57+.42*(1.-smoothstep(.28,2.46,cloth.y-knot));
     float outer=smoothstep(6.5,8.3,x);
     // Project from the curtain towards the actual sun through the
     // outside mouth. The beam falls across both folds and holdbacks.
     vec2 lightSlope=airSolar.xy/max(.09,-airSolar.z);
     vec2 sunCut=cloth+lightSlope*(clothDepth+recess);
     float admitted=halfSpan-length(vec2(sunCut.x,arch?max(.0,sunCut.y-spring):.0));
     admitted=smoothstep(-.036,.09,min(admitted,min(head-sunCut.y,sunCut.y-low)));
     vec2 hit=cloth+lightSlope*clothDepth;
     float shadowBar=min(abs(abs(hit.x)-first),abs(hit.y-mid));
     if(arch)shadowBar=min(shadowBar,abs(abs(hit.x)-.562));
     float penumbra=.023+falloff;
     float frameShade=1.-.46*exp(-shadowBar/penumbra)*min(1.,.039/penumbra);
     vec3 linen=vec3(.218,.201,.174)*daylight*shade+gold*(.041+.38*dusk)*lampLevel;
     linen+=solarTint*(.28*beam*admitted*frameShade)*(.92+.28*weave);
     // The deep outer recesses shade the top of the curtains. A much
     // thinner layer catches the light through the central fan.
     linen*=1.-outer*(.14+.38*smoothstep(2.4,4.96,height));
     linen*=foldLight*(1.-.43*tie);
     // Distinct rear returns at both sides of each recess.
     float rebate=min(radius+.053-abs(cloth.x),min(cloth.y-.92,top-cloth.y));
     linen=mix(vec3(.047,.038,.028)*(.82*sunlit+.57*dusk),linen,smoothstep(-border,.056+border,rebate));
     under=mix(under,linen,max(drawn,1.-smoothstep(-border,border,rebate)));

     // Hanging fittings projected separately from the room lining.
     // Match craft/lights.js positions and radii, including front/back
     // pairs. Trace only rays near a pendant, with a pixel-filtered
     // emitter footprint so the lights travel through the mullions.
     if(drawn<1.&&falloff<.28){
       const vec3 centres[5]=vec3[5](vec3(-.014,4.359,-.006),vec3(-6.649,3.856,-2.755),
         vec3(-6.673,3.898,2.634),vec3(6.655,3.942,-2.695),vec3(6.659,3.967,2.627));
       float lamp=0.;
       float eyeDist=max(.23,distance(cameraPosition,airPoint));
       for(int i=0;i<5;i++){
         vec3 offset=centres[i]-airPoint;
         float t=dot(offset,toAir);
         vec3 miss=offset-toAir*t;
         float d2=dot(miss,miss);
         if(d2>3.6||t<.0||t>depth)continue;
         float feather=.54*falloff*(1.+t/eyeDist);
         float skirt=(1.-smoothstep(1.21,3.6,d2))*.009/(.14+d2);
         // The crystal fittings occupy their measured centres. Reproject
         // the captured bouquet onto each hanging axis with its own
         // width, drop, occlusion and dimmer. Keep the camera ray in
         // front of the room's walls and behind the active sash.
         float scale=i==0?1.:.706;
         float zStep=offset.z/max(.018,toAir.z);
         vec2 delta=(zStep*toAir.xy-offset.xy)/scale;
         float shaftU=.5069-atan(delta.x,4.69)*.31830989;
         float shaftV=.5+atan(2.84+delta.y,length(vec2(4.69,delta.x)))*.31830989;
         vec2 bulbUV=vec2(shaftU,shaftV);
         float heightHere=shaftV-.71;
         float flare=abs(shaftU-.507);
         float envelope=mix(.049,.016,smoothstep(.0,.061,heightHere));
         envelope*=smoothstep(-.056,-.011,heightHere);
         float curtainMask=(1.-smoothstep(envelope,envelope+.005,flare))
                 *smoothstep(-.054,-.04,heightHere)*(1.-smoothstep(.068,.079,heightHere));
         float glMip=clamp(log2(1.+139.*feather/scale),0.,5.);
         vec3 crystal=textureLod(hallLining,bulbUV,glMip).rgb;
         float spark=smoothstep(.48,.93,crystal.g);
         float centreline=1.-smoothstep(.0005,.0018+feather*.04,flare);
         float suspension=centreline*smoothstep(.069,.078,heightHere)*(1.-smoothstep(.17,.22,heightHere));
         float shape=clamp(.86*curtainMask+.62*suspension,0.,1.);
         float clear=(1.-drawn)*smoothstep(-border,border,rebate);
         under=mix(under,crystal*.054*daylight,shape*clear);
         float energy=dot(crystal,vec3(.31,.59,.1));
         lamp+=hallBulb[i]*(curtainMask*(.12*energy+1.36*spark*spark*spark)+skirt*.46+.045*suspension);

       }
       float see=(1.-drawn)*smoothstep(-border,border,rebate)*(1.-smoothstep(.11,.28,falloff));
       under+=lamp*see*(1.63+1.74*dusk)*vec3(1.,.776,.481);
     }
   }else if(ground){
     // Screened at street level, with a clear transom and a warm
     // view into the foyer. The opening leaf retains its live alpha.
     float door=1.-smoothstep(.76,.86,x);
     vec2 lining=xy+slope*1.32;
     float pool=exp(-.61*pow(abs(lining.y+.93),2.));
     float passage=abs(fract((lining.x+.04)*1.35)-.5);
     float light=.011+door*(.17+.60*pool+.31*passage+.82*exp(-6.5*abs(lining.y+1.52)));
     under+=gold*(.018+.84*dusk)*litRooms*light;
     float transom=smoothstep(-1.53,-.38,height);
     under+=(1.-door)*transom*vec3(.038,.048,.062)*sunlit;
     if(vColor.r>max(.028,vColor.g*2.3))under=screenRed(xy)*(.16+.84*sunlit);
   }else{
     // Partly lowered linen at the end bays and a narrow glimpse of
     // warm gallery light. Give the two sides different blind heights.
     vec2 lining=vec2(localX,height)+slope*.16;
     vec2 lengths=attic?vec2(.68,.23):square?vec2(.18,.61):vec2(.88,.94);
     float lengthDown=signedX>0.?lengths.y:lengths.x;
     float lip=mix(head,low,lengthDown);
     float hem=lining.y-lip;
     float lowered=smoothstep(-.009-falloff,.009+falloff,hem);
     float foldPhase=lining.x*32.+.92*sin(11.*lining.x+axis)+.19*lining.y;
     float fold=.88+(.154*cos(foldPhase)-.046*cos(foldPhase*2.))*fine;
     float practical=.70+.26*sin(2.85*axis+2.1*sign(signedX));
     vec2 bank=vec2(localX,height)+slope*1.8;
     float pool=exp(-1.28*pow(abs(bank.x-.12*sign(signedX)),2.));
     float edge=smoothstep(.0,.24,min(head-lining.y,halfSpan-abs(lining.x)));
     float drop=smoothstep(.0,.32,head-lining.y);
     vec3 blind=vec3(.185,.19,.196)*daylight*(.52+.48*drop);
     blind+=solarTint*beam*.137*edge;
     blind*=fold*(.72+.28*edge);
     vec3 room=vec3(.012,.016,.02)*daylight;
     vec3 light=gold*(.018+.41*dusk)*litRooms*practical;
     room+=light*(.43+.67*pool);
     blind+=light*fold*(.28+.50*drop);
     float seam=exp(-abs(hem)/(.012+.38*falloff))*min(1.,.037/falloff);
     under+=mix(room,blind,lowered)*(1.-.24*seam);
     under+=vec3(.104,.092,.074)*seam*daylight;
   }
   outgoingLight=(under*(1.-glaze)+reflected)*reveal;
   if(!ground){
     float fillet=(1.-smoothstep(.0,.006+.45*falloff,abs(sash-.023)))*min(1.,.008/falloff);
     outgoingLight+=vec3(.14,.155,.165)*sunlit*fillet*reveal;
   }
 }
`


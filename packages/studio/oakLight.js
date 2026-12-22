// Rebuild with python docs/verifyOakLight.py --update after updating the
// surveyed photo. 42 × 21 × RGB averages in linear light, square-root packed.
const samples='hmRFeVg6blAydFQ2gF0/jW1MnoBeqY1orpNsnoRfknZTkHNQjHJRhm5Rg2pKg2hChGc/el01e2VSnZOVwsHOsq65g3Ntb1UsbVAjdlcieFknfV4lgmQzh2c0kG85mnc+o4NJpodOpIVMoH8+mHMxjmYvg1ksfFQqiF4uk2wvj3FfgmZUdVxNe2FRiWtZlHhjnYJoqo9uqpBunoZmk3lajHJWhm9XgmxVgmtOhGtIgGZCe2VRj396tbC9w8bZtbXFlY2RhnVrfGZPdl00dlswfGE1hWpIim9JjnRRnH9YooVYpopcrJBorpFrq4xrmnpdjGtQhGRKknFWoYJjmoR6kXtzg3BsinVvloB3noh9pI59rZZ9rpd8ppB4oYt0mIJrkHtoiHVlinViiHFUh3JekIB4mY6Qq6a1qam9q6u+nZmkmI+SkoSBhHJhhm9PjHZej3ljl4Jun4x6rZiBsZp+s5t+uaGHu6WPvqmUpI16kXdjjHFbmIBssZuIoIyBloN6jHlzkX52m4d9qJSHsJuJtZ+KtaCHsJyGrZmCp5J7oY14jntrjHhnlH9slYJyl4h/p5uaq6CkqaKro52nmZKZn5aalIiFk4N4nox8nol1nIhzoI15rJqKvKqZuaaRuaSLvaiSxLCexLKht6OSqJB6oYdvrpiEvqubp5OCoYt6lX9ynIZ2pI59sJuJvaeSu6aSvqmUuaaRsp+KrJiEoo57loJwlIBunYl5m4l6n5GKqZyYo5eUtqyssKanoZaUopeVmY2KnI2CoI+AnYp4nIl2n415rZyLuamataOQt6ONvaqVvqyauamds6SZrZeFqI94sqCSs6SZoox3m4Ntln5rmoJtnYZwrJaBuaSPu6iVtaOQsZ+Mr56NoJCBjn1ukX5ukoBwloNzmop/m46Io5eTpJmXp56fo5ucm5GQmI2JlIiFlYmClIV7lYR3mId3loZ3npGFp5uSoZSIpZaHs6KOuaaTuqmZsaGVq5eIqZJ9rJqOt6aZnYZvk3pki3Nej3dhmYFqoYt2rJiFtaKOrZ2LpJSDpZWEmYl7jn5wl4Rxl4RyloV2mouAoZSMqJyXp56cpJycoJiYoJaToZWQl4yHlYqDlId9kIJ3joB1k4V7m4+Hm5CKnZKLn5OIpZiJqZqKqpmIp5SGpZF/oYt2pZKEqZeHmYFpkHdfinFZjXRblXxjn4hwpJB5qpeArZuIqJiFo5J+mId0mId0nIt5lYRzmot8nY+DoZSLoZaRo5qXopqYopiWppuWppuVnpKLnI+GlYmAkIR8joJ4k4d9m5CHpJmSp52WpZmPqp2QppeInYx7l4RxmoRvloBqmIRxmIZ0mX5ijXJWgWdQhmxSlHhcn4VpoYpwppF6rZqErZuEpJB4nIhxmoZwnYx5nYp4n415pZWEp5iLrZ+VrqSesKair6Sgqp6YppqQpZeJopSGmIuBlIh/k4d/kYV6l4uBnZGHoJSJo5SHo5SEoZKCnIp1l4JqlHxik3pilH1kmoZvi3Nah21Ue2JLgWdPi3FXjHZfkX1nnopzoo96n415nYp0mYdxlIJul4Z0l4Z1mol5oJKDppmNrqKZs6ijs6mlsKairKCZp5qOpJWGno9/k4V4kYR5lIh+kYV6lIh+mY2Bm46CoJGCnY18nIx6modxmYJmknhbk3ldlHpdmYRrg2xUfGRNcFpGdl9Jg2pSg21Yi3dklIFuno15nIp2moh0mIZxloRyk4Jxjn5slIRynI6Ao5aJqp6VraOdrqSfsKWfr6SbqJuNoZJ/mYp1kIFwjoBykIN2kIR5jIB3kYV7l4p+oJGDno15loZylIFsln5ilXpalHlalXtclYBmhW5Wdl9IbFZBcFpEfWdPinVdkHxmmIVvoo95m4l0l4Vwk4FrmIVxl4ZzmYdxmIdwno57ppmLqZ2SqZ6Wq6GarKKbqZ6TpJaEoJB5mopykoFskoJvkIBvj4Fzj4N3k4d8m46CopSEoZF8m4lymINoknlaknZVkXRUkHVVlX5hjHRZgGdMdVxDemFHh25Sk3tio451pJB4qJR9pJF6n4x1oI53not1l4VvloNqmYZropB4pZeGppqNqZ6Uq6CYq5+Xp5uNpJSAoI51m4pwlYRrk4Jsk4JvkoJvlYd4mYt9n5B+p5eBpJJ4nYhrnIVil31Zl3lUk3VRlnlUm4NgkHZYim5Pf2NGhWhKjnJTln5hp5F2qpV8rpuDqpiBppR9pJF5n4tzl4RslIFomIVumYhyno57pJaHqJyQp5uQpZmNp5mKppWAn41xmodqloRpjXtijnxkkIBqlIRxnIx3o5J5ppV6opBymIRlmoJem4Famn1WlXdTnH9XnIRekXdYjXBQfWFEhWlLkXRVknpcnohspZF4rJmCpZN8nox3mohzlYNuk4Bokn5lkX5mloNrl4ZvnIx2nY+AnY+Cm46BnI16mohvlYBhl4Nikn5hjntfjXhcj3xhmYZroY5wppR1qJV0qZZzoo5qn4hjnYZilnxYj3NSm4JdnodjlHlaiWxMfmBEg2ZHkHNTl35gpY1vq5V5rpqBq5d+o492oI11mYZvk35lknxfk31hloFml4JmmYVrnot0mohymIZxlYFplX9emIBZl39YkXpYkXtalH1alH1anYhlqJNtrphxrZhwrphvrZZrpY9om4RhkHZUi29Ok3tZoYpln4JhjnBQhGVIiGlKl3lZpopptJl3uJ9+uqKDtZ5/r5h5qpR4nIZsmIJnlX5hkntel4BilX5flX5jnYZqnYZpoolonoNem39UlnlOl3pNlnpOlntRkXZOkHdQoYhcrJNjs5pos5poq5JjqJBkq5JnnoVelXlSkXRPmH5XpYxjl3lajG1Of2BDhWZIk3RVm39gqY9vsJd5tZx8tZ18sJh4qJBxnYZqmIBkln1glHteln1eknlcknldk3tgl35hnIFgmn1Zmn1UmHpOlXZHmXlHlXdImHlJnX5KqoxUt5lftpletJhetJhgtJhjtJhln4RZkHRKj3BGlHlQq49ggmZMeV1DblI6c1c/f2NIh2tRmH1hnoVqn4dsoYhqnoVnmIBlinVfhXBahG5Xg21Wg21VhG1ShW5WhG5ahG9dhG1Wh29UhmxNhWtHjW9Fj3FDiWtAim1Ck3RFnH1MooNOqItWpYpXpopZoYZYooldm4JchWxMfmRFj3ZUoYhfdVxEa1E8aEw3ak85blU/gGVMjnNYknlelXxinIFkl3xfkHVbiG9Yg2xWfWdQgmpTgmlRfmNChWpJgWxaeWlcgGxdgWtWe2NId1w9el48fWE9gWQ/g2U9i2xBk3JFlndJmXxOm39ToIRWm35Rm4BVlX1af2lQeWFJiXJWm4FZd11GXUc2ak06ZEo5ZE07hmpQj3RXlXpdl31imn5hlnlbkXVZim5VgmhRgWdOim1TiWxSjWxOi25NfWhWdGdifW1lfGdXgGRHf2NBgGM/gGM/gmRAg2Q8impBj29FlHRIknRKlXhQl3lPlXdLj3NKlX1afGdQemNNhG5UlnxV'

// Layer zero's alpha was constant. Three 256 × 80 strips now carry the
// low-frequency room illumination measured by native/timber.py. The scan's
// mirrored edge limits stay more than two pixels from every strip boundary.
// Evaluate the cubic B-spline once at material creation. Linear filtering
// on this small field replaces the native renderer's per-pixel cubic lookup.
function spans(source,n){
 const weights=new Float32Array(n*4), taps=new Uint8Array(n*4)
 for(let i=0;i<n;i++){
   const s=(i+.5)*source/n-.5,base=Math.floor(s),a=s-base,b=1-a,j=4*i
   weights[j]=b*b*b/6
   weights[j+1]=(4-6*a*a+3*a*a*a)/6
   weights[j+2]=(4-6*b*b+3*b*b*b)/6
   weights[j+3]=a*a*a/6
   for(let k=0;k<4;k++)taps[j+k]=Math.max(0,Math.min(source-1,base+k-1))
 }
 return {weights,taps}
}
export function writeOakLight(bytes){
 const encoded=atob(samples)
 const x=spans(42,256),y=spans(21,80)
 const temp=new Float32Array(21*256)
 for(let c=0;c<3;c++){
   for(let j=0;j<21;j++)for(let i=0;i<256;i++){
     let v=0
     for(let k=i*4;k<i*4+4;k++){
       const e=encoded.charCodeAt((42*j+x.taps[k])*3+c)
       v+=x.weights[k]*e*e
     }
     temp[j*256+i]=v
   }
   for(let j=0;j<80;j++)for(let i=0;i<256;i++){
     let v=0
     for(let k=j*4;k<j*4+4;k++)v+=y.weights[k]*temp[y.taps[k]*256+i]
     bytes[4*((c*80+j)*256+i)+3]=Math.round(Math.sqrt(v))
   }
 }
}

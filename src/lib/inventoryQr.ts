// Fixed QR Model 2, version 3-L (29 modules), byte mode, mask 0.
// 55 data codewords + 15 Reed–Solomon codewords, one block.
// Our RM-C/RM-U UUID codes are ASCII, 41 bytes, within the 53-byte limit.
const SIZE = 29;
function multiply(a: number, b: number) {
  let result = 0;
  while (b) { if (b & 1) result ^= a; b >>>= 1; a <<= 1; if (a & 256) a ^= 0x11d; }
  return result;
}
function ecc(data: number[]): number[] {
  let generator = [1], root = 1;
  for (let i = 0; i < 15; i++) {
    const next = Array(generator.length + 1).fill(0) as number[];
    generator.forEach((v, j) => { next[j] ^= v; next[j + 1] ^= multiply(v, root); });
    generator = next; root = multiply(root, 2);
  }
  const remainder = [...data, ...Array(15).fill(0)] as number[];
  for (let i = 0; i < data.length; i++) {
    const factor = remainder[i];
    generator.forEach((v, j) => { remainder[i+j] ^= multiply(v, factor); });
  }
  return remainder.slice(data.length);
}
export function inventoryQrMatrix(value: string): boolean[][] {
  const bytes = new TextEncoder().encode(value);
  if (bytes.length > 53) throw new Error('QR-код слишком длинный');
  const bits: number[] = [];
  const append = (v: number, count: number) => { for (let i = count - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  append(4,4); append(bytes.length,8); bytes.forEach(b => append(b,8));
  append(0, Math.min(4,440-bits.length)); while(bits.length % 8) bits.push(0);
  const data = Array.from({length:bits.length/8},(_,i) => bits.slice(i*8,i*8+8).reduce((a,b)=>(a<<1)|b,0));
  for (let i=0;data.length<55;i++) data.push(i%2 === 0 ? 236 : 17);
  const code = [...data,...ecc(data)];
  const grid = Array.from({length:SIZE},()=>Array<boolean>(SIZE).fill(false));
  const reserved = Array.from({length:SIZE},()=>Array<boolean>(SIZE).fill(false));
  const set = (x:number,y:number,dark:boolean) => { if(x>=0&&y>=0&&x<SIZE&&y<SIZE){grid[y][x]=dark;reserved[y][x]=true;} };
  const finder = (cx:number,cy:number) => {
    for(let dy=-4;dy<=4;dy++) for(let dx=-4;dx<=4;dx++){
      const d=Math.max(Math.abs(dx),Math.abs(dy));
      set(cx+dx,cy+dy,d!==2&&d!==4);
    }
  };
  finder(3,3); finder(SIZE-4,3); finder(3,SIZE-4);
  for(let i=8;i<SIZE-8;i++){set(i,6,i%2===0);set(6,i,i%2===0);}
  for(let y=-2;y<=2;y++) for(let x=-2;x<=2;x++)set(22+x,22+y,Math.max(Math.abs(x),Math.abs(y))!==1);
  // Format word L / mask 0, including BCH remainder and XOR mask.
  const format=0x77c4, bit=(i:number)=>((format>>>i)&1)!==0;
  for(let i=0;i<6;i++)set(8,i,bit(i));
  set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));
  for(let i=9;i<15;i++)set(14-i,8,bit(i));
  for(let i=0;i<8;i++)set(SIZE-1-i,8,bit(i));
  for(let i=8;i<15;i++)set(8,SIZE-15+i,bit(i));
  set(8,SIZE-8,true);
  let index=0, upward=true;
  for(let right=SIZE-1;right>=1;right-=2){
    if(right===6)right--;
    for(let step=0;step<SIZE;step++){
      const y=upward?SIZE-1-step:step;
      for(let dx=0;dx<2;dx++){
        const x=right-dx;
        if(reserved[y][x])continue;
        const dark=index<code.length*8&&((code[index>>>3]>>>(7-index%8))&1)!==0;
        grid[y][x]=dark!==((x+y)%2===0); index++;
      }
    }
    upward=!upward;
  }
  return grid;
}
export function inventoryQrSvg(value: string): string {
  const matrix = inventoryQrMatrix(value);
  const path = matrix.flatMap((row,y)=>row.map((dark,x)=>dark?'M'+(x+4)+' '+(y+4)+'h1v1h-1z':'')).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 37 37" width="370" height="370" shape-rendering="crispEdges"><path fill="white" d="M0 0h37v37H0z"/><path fill="black" d="'+path+'"/></svg>';
}

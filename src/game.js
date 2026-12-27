(() => {
  'use strict';
  const canvas = document.querySelector('#view'), ctx = canvas.getContext('2d', { alpha: false });
  const $ = (s) => document.querySelector(s);
  const ui = {
    hud: $('#hud'), title: $('#title-screen'), pause: $('#pause-screen'), settings: $('#settings-screen'), end: $('#end-screen'),
    health: $('#health-fill'), armor: $('#armor-fill'), hp: $('#health-number'), ap: $('#armor-number'), ammo: $('#ammo-current'), reserve: $('#ammo-reserve'),
    wave: $('#wave-text'), objective: $('#objective-text'), kills: $('#final-kills'), finalWave: $('#final-wave'), accuracy: $('#final-accuracy'),
    message: $('#center-message'), hit: $('#hit-marker'), feed: $('#kill-feed'), banner: $('#round-banner'), toast: $('#toast'), cross: $('#crosshair'),
    interaction: $('#interaction'), interactionLabel: $('#interaction-label'), damage: $('#damage-flash'), state: $('#operator-state'),
    weaponName: $('#weapon-name'), weaponClass: $('#weapon-class'), ammoLabel: $('#reload-label'),
  };
  const TAU = Math.PI * 2, MAP_W = 18, MAP_H = 18, FOV = Math.PI / 3;
  let W = 960, H = 540, quality = 1, pixelRatio = 1, lastTime = 0, elapsed = 0;
  const player = { x: 3.5, y: 3.5, angle: .35, health: 100, armor: 50, ammo: 30, reserve: 120, weapon: 0, kills: 0, shots: 0, hits: 0, bob: 0, recoil: 0, flash: 0, hurt: 0, moving: 0, dead: false };
  const weapons = [
    { name: 'VANGUARD', model: 'AR-9', kind: 'ASSAULT RIFLE', mag: 30, reserve: 120, damage: 42, rate: .105, reload: 1.25, spread: .045, color: '#b8a37a' },
    { name: 'BREACHER', model: 'K-12', kind: 'COMBAT SHOTGUN', mag: 8, reserve: 40, damage: 22, pellets: 7, rate: .64, reload: 1.5, spread: .18, color: '#8e9a8a' },
  ];
  let map, enemies = [], pickups = [], particles = [], decor = [], zBuffer = [], keys = Object.create(null), pointerLocked = false;
  let state = 'menu', wave = 1, waveDelay = 0, shotTimer = 0, reloading = false, reloadTimer = 0, reloadDuration = 0, messageTimer = 0, bannerTimer = 0, toastTimer = 0, feedTimer = 0, totalTime = 0;
  let sens = 1, volume = .55, audio = null, touchFire = false, aimTouch = null, useTouch = matchMedia('(pointer: coarse)').matches;

  function buildMap() {
    map = Array.from({ length: MAP_H }, (_, y) => Array.from({ length: MAP_W }, (_, x) => (x === 0 || y === 0 || x === MAP_W - 1 || y === MAP_H - 1) ? 1 : 0));
    // Cold-storage bays: waist-high crate stacks, pillars and a broken central lane.
    const blocks = [
      [5,2,2],[6,2,2],[11,2,3],[12,2,3],[3,5,2],[4,5,2],[8,4,3],[9,4,3],
      [13,5,2],[14,5,2],[2,8,3],[5,8,3],[6,8,3],[11,8,2],[15,8,2],
      [3,12,2],[4,12,2],[8,11,3],[9,11,3],[13,12,3],[14,12,3],
      [6,15,2],[7,15,2],[11,15,3],[12,15,3], [2,4,1],[15,4,1],[2,14,1],[15,14,1]
    ];
    for (const [x,y,t] of blocks) map[y][x] = t;
    // broad cross lanes keep movement readable and combat flowing
    for (let x=7;x<=10;x++){map[7][x]=0;map[10][x]=0}
    for (let y=7;y<=10;y++){map[y][7]=0;map[y][10]=0}
  }
  function wallAt(x,y){ const ix=Math.floor(x),iy=Math.floor(y); return ix<0||iy<0||ix>=MAP_W||iy>=MAP_H||map[iy][ix]!==0; }
  function clearLine(x1,y1,x2,y2){const dx=x2-x1,dy=y2-y1,n=Math.ceil(Math.hypot(dx,dy)*12);for(let i=1;i<n;i++){const t=i/n;if(wallAt(x1+dx*t,y1+dy*t))return false}return true}
  function resize(){
    const rect=canvas.getBoundingClientRect(); pixelRatio=Math.min(devicePixelRatio||1,1.5);
    W=Math.max(480,Math.round(rect.width*pixelRatio*quality));H=Math.max(300,Math.round(rect.height*pixelRatio*quality));
    canvas.width=W;canvas.height=H;ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';zBuffer=new Float32Array(W);
  }
  function initAudio(){if(audio)return;try{audio=new(window.AudioContext||window.webkitAudioContext)()}catch(_){}}
  function tone(freq,duration,type='sine',gain=.04,slide=0){if(!audio||volume<=0)return;const o=audio.createOscillator(),g=audio.createGain();o.type=type;o.frequency.setValueAtTime(freq,audio.currentTime);if(slide)o.frequency.exponentialRampToValueAtTime(Math.max(30,freq+slide),audio.currentTime+duration);g.gain.setValueAtTime(gain*volume,audio.currentTime);g.gain.exponentialRampToValueAtTime(.001,audio.currentTime+duration);o.connect(g).connect(audio.destination);o.start();o.stop(audio.currentTime+duration)}
  function noise(duration=.12,gain=.08,filter=1300){if(!audio||volume<=0)return;const n=Math.floor(audio.sampleRate*duration),b=audio.createBuffer(1,n,audio.sampleRate),d=b.getChannelData(0);for(let i=0;i<n;i++)d[i]=(Math.random()*2-1)*(1-i/n);const s=audio.createBufferSource(),f=audio.createBiquadFilter(),g=audio.createGain();s.buffer=b;f.type='lowpass';f.frequency.value=filter;g.gain.value=gain*volume;s.connect(f).connect(g).connect(audio.destination);s.start()}
  const sfx={
    shot(){noise(.11,.23,900);tone(73,.13,'sawtooth',.07,-38);tone(780,.035,'triangle',.025,-500)}, reload(){tone(340,.09,'square',.025,-150);setTimeout(()=>tone(260,.13,'square',.025,160),150);setTimeout(()=>noise(.12,.035,1900),360)}, hit(){tone(980,.07,'triangle',.035,-420)}, hurt(){noise(.21,.11,400);tone(95,.2,'sine',.06,-35)}, pickup(){tone(650,.08,'sine',.035,220);setTimeout(()=>tone(920,.12,'sine',.025,180),65)}, empty(){tone(190,.07,'square',.025,-50)}, wave(){tone(220,.3,'sawtooth',.025,160);setTimeout(()=>tone(440,.32,'sine',.025,150),170)}, kill(){tone(160,.09,'triangle',.025,-70)}
  };
  function showToast(text){ui.toast.textContent=text;ui.toast.classList.add('show');toastTimer=1.8}
  function center(text,duration=1.4){ui.message.textContent=text;messageTimer=duration}
  function addFeed(){const el=document.createElement('div');el.className='feed-item';el.innerHTML='HOSTILE <b>///</b> NEUTRALIZED';ui.feed.prepend(el);while(ui.feed.children.length>3)ui.feed.lastChild.remove();feedTimer=3.8}
  function resetGame(){
    buildMap();Object.assign(player,{x:3.5,y:3.5,angle:.35,health:100,armor:50,ammo:30,reserve:120,weapon:0,kills:0,shots:0,hits:0,bob:0,recoil:0,flash:0,hurt:0,moving:0,dead:false});
    enemies=[];pickups=[];particles=[];decor=[];wave=1;waveDelay=0;shotTimer=0;reloading=false;reloadTimer=0;totalTime=0;keys=Object.create(null);
    for(let i=0;i<30;i++){let x=1.5+Math.random()*15,y=1.5+Math.random()*15;if(!wallAt(x,y))decor.push({x,y,type:Math.random()})}
    spawnWave();syncHud();
  }
  function spawnWave(){
    const count=3+wave*2;
    for(let i=0;i<count;i++){
      let x,y,tries=0;do{x=1.5+Math.random()*15;y=1.5+Math.random()*15;tries++}while((wallAt(x,y)||Math.hypot(player.x-x,player.y-y)<7||enemies.some(e=>Math.hypot(e.x-x,e.y-y)<1.3))&&tries<200);
      if(tries>=200)continue;
      const brute=wave>=3&&i%5===4;
      enemies.push({x,y,angle:Math.random()*TAU,hp:brute?150:100,maxHp:brute?150:100,speed:(brute?.6:.86)+Math.min(wave*.035,.18),cool:.8+Math.random()*1.2,attack:0,stun:0,brute,seed:Math.random()*20,move:0});
    }
    ui.objective.textContent='NEUTRALIZE HOSTILES';ui.wave.textContent=`WAVE ${String(wave).padStart(2,'0')} — ${count} HOSTILES`;
    ui.banner.querySelector('strong').textContent=String(wave).padStart(2,'0');ui.banner.classList.add('show');bannerTimer=2.5;sfx.wave();
  }
  function startGame(){initAudio();if(audio?.state==='suspended')audio.resume();resetGame();state='playing';ui.title.classList.add('hidden');ui.pause.classList.add('hidden');ui.end.classList.add('hidden');ui.hud.classList.remove('hidden');if(useTouch)$('#mobile-controls').classList.add('visible');else canvas.requestPointerLock?.();showToast('OPERATOR ACTIVE // CLEAR THE SECTOR');}
  function pauseGame(){if(state!=='playing')return;state='paused';ui.pause.classList.remove('hidden');document.exitPointerLock?.()}
  function resumeGame(){if(state!=='paused')return;state='playing';ui.pause.classList.add('hidden');if(!useTouch)canvas.requestPointerLock?.()}
  function finishGame(won){state='ended';document.exitPointerLock?.();$('#mobile-controls').classList.remove('visible');ui.end.classList.remove('hidden');$('#end-kicker').textContent=won?'OPERATION COMPLETE // EXTRACTION':'OPERATOR DOWN // MISSION FAILED';$('#end-title').innerHTML=won?'NIGHT<br><span>SECURED.</span>':'LIGHTS<br><span>OUT.</span>';$('#end-copy').textContent=won?'Five waves. One very long night.':'The sector keeps its secrets. Next time, keep moving.';ui.kills.textContent=String(player.kills).padStart(2,'0');ui.finalWave.textContent=String(Math.min(wave,5)).padStart(2,'0');$('#final-accuracy').textContent=player.shots?`${Math.round(player.hits/player.shots*100)}%`:'0%'}

  function syncHud(){ui.health.style.width=`${player.health}%`;ui.armor.style.width=`${player.armor}%`;ui.hp.textContent=Math.ceil(player.health);ui.ap.textContent=Math.ceil(player.armor);ui.ammo.textContent=player.ammo;ui.reserve.textContent=player.reserve;const w=weapons[player.weapon];ui.weaponName.innerHTML=`${w.name} <span>${w.model}</span>`;ui.weaponClass.textContent=w.kind;ui.ammoLabel.textContent=reloading?'RELOADING…':player.weapon===0?'FULL METAL JACKET':'12 GAUGE // BUCKSHOT';ui.state.textContent=player.health<30?'CRITICAL':player.health<60?'WOUNDED':'READY';ui.state.style.color=player.health<30?'#e56e5d':player.health<60?'#e6a65e':'#80b391'}
  function getNearestPickup(){let best=null,d=1.2;for(const p of pickups){const n=Math.hypot(p.x-player.x,p.y-player.y);if(n<d){best=p;d=n}}return best}
  function interact(){const p=getNearestPickup();if(!p)return;if(p.type==='med'){player.health=Math.min(100,player.health+35);showToast('FIELD DRESSING // +35 HEALTH')}else if(p.type==='armor'){player.armor=Math.min(100,player.armor+30);showToast('ARMOR PLATE // +30 ARMOR')}else{player.reserve+=player.weapon===0?35:12;showToast('AMMUNITION SECURED')}pickups.splice(pickups.indexOf(p),1);syncHud();sfx.pickup()}
  function reload(){if(state!=='playing'||reloading)return;const w=weapons[player.weapon],needed=w.mag-player.ammo;if(needed<=0||player.reserve<=0){sfx.empty();return}reloading=true;reloadDuration=w.reload;reloadTimer=reloadDuration;player.recoil=Math.max(player.recoil,.1);syncHud();sfx.reload()}
  function switchWeapon(index){if(state!=='playing'||index===player.weapon)return;player.weapon=index;reloading=false;shotTimer=.15;syncHud();tone(280,.06,'square',.02,130)}
  function fire(){if(state!=='playing'||shotTimer>0||reloading)return;const w=weapons[player.weapon];if(player.ammo<=0){sfx.empty();if(player.reserve)reload();return}player.ammo--;player.shots++;shotTimer=w.rate;player.recoil=Math.min(player.recoil+.8,1.4);player.flash=.08;syncHud();sfx.shot();
    const spread=w.spread*(player.moving?1.65:1)*(player.weapon===1?1:1);let didHit=false;
    for(let pellet=0;pellet<(w.pellets||1);pellet++){
      const aim=player.angle+(Math.random()-.5)*spread*(w.pellets?2.4:1), candidates=enemies.filter(e=>e.hp>0).map(e=>{let a=Math.atan2(e.y-player.y,e.x-player.x),delta=Math.atan2(Math.sin(a-aim),Math.cos(a-aim)),dist=Math.hypot(e.x-player.x,e.y-player.y);return{e,delta,dist}}).filter(v=>Math.abs(v.delta)<(v.e.brute?.12:.085)+(w.pellets?.06:0)&&v.dist<12&&clearLine(player.x,player.y,v.e.x,v.e.y)).sort((a,b)=>a.dist-b.dist);
      if(candidates.length){const {e,dist}=candidates[0];e.hp-=w.damage*(1-dist*.025);e.stun=.18;e.angle=Math.atan2(e.y-player.y,e.x-player.x);player.hits++;didHit=true;for(let j=0;j<4;j++)particles.push({x:e.x+(Math.random()-.5)*.3,y:e.y+(Math.random()-.5)*.3,vx:(Math.random()-.5)*2,vy:(Math.random()-.5)*2,life:.25+Math.random()*.2,type:'blood'});if(e.hp<=0){player.kills++;sfx.kill();addFeed();if(Math.random()<.28)pickups.push({x:e.x,y:e.y,type:Math.random()<.34?'med':Math.random()<.5?'armor':'ammo',phase:Math.random()*TAU});} }
    }
    if(didHit){ui.hit.classList.add('active');setTimeout(()=>ui.hit.classList.remove('active'),115);sfx.hit()}
    for(let i=0;i<(w.pellets||1)*2;i++)particles.push({x:player.x+Math.cos(player.angle)*.7,y:player.y+Math.sin(player.angle)*.7,vx:Math.cos(player.angle+(Math.random()-.5)*1.8)*(1+Math.random()*2),vy:Math.sin(player.angle+(Math.random()-.5)*1.8)*(1+Math.random()*2),life:.25+Math.random()*.25,type:'spark'});
  }
  function hurtPlayer(amount){if(player.dead)return;let damage=amount;if(player.armor>0){const absorbed=Math.min(player.armor,amount*.68);player.armor-=absorbed;damage-=absorbed*.72}player.health=Math.max(0,player.health-damage);player.hurt=.38;ui.damage.classList.add('active');setTimeout(()=>ui.damage.classList.remove('active'),130);syncHud();sfx.hurt();if(player.health<=0){player.dead=true;setTimeout(()=>finishGame(false),550)}}
  function update(dt){
    elapsed+=dt;totalTime+=dt;shotTimer=Math.max(0,shotTimer-dt);player.recoil=Math.max(0,player.recoil-dt*2.5);player.flash=Math.max(0,player.flash-dt);player.hurt=Math.max(0,player.hurt-dt);messageTimer=Math.max(0,messageTimer-dt);bannerTimer=Math.max(0,bannerTimer-dt);toastTimer=Math.max(0,toastTimer-dt);feedTimer=Math.max(0,feedTimer-dt);
    if(messageTimer<=0)ui.message.textContent='';if(bannerTimer<=0)ui.banner.classList.remove('show');if(toastTimer<=0)ui.toast.classList.remove('show');if(feedTimer<=0&&ui.feed.firstChild)ui.feed.firstChild.remove();
    if(state!=='playing')return;
    if(reloading){reloadTimer-=dt;if(reloadTimer<=0){const w=weapons[player.weapon],n=Math.min(w.mag-player.ammo,player.reserve);player.ammo+=n;player.reserve-=n;reloading=false;syncHud();tone(440,.07,'square',.025,110)}}
    let turn=0,forward=0,strafe=0;if(keys.ArrowLeft||keys.KeyQ)turn-=1;if(keys.ArrowRight||keys.KeyE)turn+=1;
    if(keys.KeyW||keys.ArrowUp)forward+=1;if(keys.KeyS||keys.ArrowDown)forward-=1;if(keys.KeyA)strafe-=1;if(keys.KeyD)strafe+=1;
    const movingButtons=document.querySelectorAll('[data-move].pressed');for(const b of movingButtons){const a=b.dataset.move;if(a==='forward')forward++;if(a==='back')forward--;if(a==='left')strafe--;if(a==='right')strafe++}
    player.angle=(player.angle+turn*dt*2.4+TAU)%TAU;
    const moving=Math.min(1,Math.hypot(forward,strafe));player.moving+=(moving-player.moving)*Math.min(1,dt*8);
    const speed=(keys.ShiftLeft||keys.ShiftRight?4.05:2.65),dx=(Math.cos(player.angle)*forward-Math.sin(player.angle)*strafe)*speed*dt,dy=(Math.sin(player.angle)*forward+Math.cos(player.angle)*strafe)*speed*dt;
    if(!wallAt(player.x+dx+.18*Math.sign(dx),player.y))player.x+=dx;if(!wallAt(player.x,player.y+dy+.18*Math.sign(dy)))player.y+=dy;
    player.bob+=dt*(moving?11*(speed/2.65):2);
    if((keys.Space||touchFire)&&shotTimer<=0)fire();
    if(keys.KeyR) {keys.KeyR=false;reload()}
    if(keys.Digit1)switchWeapon(0);if(keys.Digit2)switchWeapon(1);if(keys.KeyE){keys.KeyE=false;interact()}
    let alive=0;
    for(const e of enemies){if(e.hp<=0)continue;alive++;e.cool-=dt;e.stun=Math.max(0,e.stun-dt);e.attack=Math.max(0,e.attack-dt);const dx=player.x-e.x,dy=player.y-e.y,dist=Math.hypot(dx,dy);e.angle=Math.atan2(dy,dx);e.move+=dt*4;
      if(dist>1.45&&e.stun<=0){const speed=e.speed*(dist<3?.35:1);const vx=Math.cos(e.angle)*speed*dt,vy=Math.sin(e.angle)*speed*dt;if(!wallAt(e.x+vx+.22*Math.sign(vx),e.y))e.x+=vx;if(!wallAt(e.x,e.y+vy+.22*Math.sign(vy)))e.y+=vy;
        // Gentle separation prevents a pile-up while preserving pack pressure.
        for(const other of enemies){if(other===e||other.hp<=0)continue;const d=Math.hypot(e.x-other.x,e.y-other.y);if(d<.58&&d>.001){e.x+=(e.x-other.x)/d*dt*.25;e.y+=(e.y-other.y)/d*dt*.25}}
      }
      if(dist<1.55&&e.attack<=0){e.attack=1.1;hurtPlayer(8+wave*.75)}
      else if(dist<9&&e.cool<=0&&clearLine(e.x,e.y,player.x,player.y)){e.cool=Math.max(.7,1.65-wave*.07)+Math.random()*.6;setTimeout(()=>{if(state==='playing'&&player.health>0&&Math.hypot(player.x-e.x,player.y-e.y)<11&&clearLine(e.x,e.y,player.x,player.y)){const accuracy=Math.max(.12,.58-Math.hypot(player.x-e.x,player.y-e.y)*.045);if(Math.random()<accuracy)hurtPlayer(6+wave*.55);else{const side=Math.random()<.5?-1:1;particles.push({x:player.x+Math.cos(player.angle+side*.3)*1.4,y:player.y+Math.sin(player.angle+side*.3)*1.4,vx:0,vy:0,life:.2,type:'near'})}}},350+Math.random()*500)}
    }
    enemies=enemies.filter(e=>e.hp>0);
    for(const p of particles){p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=.94;p.vy*=.94;p.life-=dt}particles=particles.filter(p=>p.life>0);
    const near=getNearestPickup();ui.interaction.classList.toggle('visible',!!near);if(near)ui.interactionLabel.textContent=`${near.type==='med'?'FIELD DRESSING':near.type==='armor'?'ARMOR PLATE':'AMMO'} // PICK UP`;
    if(!alive&&enemies.length===0){if(waveDelay<=0){waveDelay=4;ui.objective.textContent='SECTOR CLEAR';ui.wave.textContent=`WAVE ${String(wave).padStart(2,'0')} — COMPLETE`;center('SECTOR CLEAR // RESUPPLY INCOMING',2.2);setTimeout(()=>{if(state==='playing')pickups.push({x:player.x+Math.cos(player.angle)*1.5,y:player.y+Math.sin(player.angle)*1.5,type:'med',phase:0})},1000)}}
    if(waveDelay>0){waveDelay-=dt;if(waveDelay<=0){wave++;if(wave>5)finishGame(true);else spawnWave()}}
  }
  function castRay(angle){const rayX=Math.cos(angle),rayY=Math.sin(angle);let mx=Math.floor(player.x),my=Math.floor(player.y);const deltaX=Math.abs(1/rayX),deltaY=Math.abs(1/rayY);const stepX=rayX<0?-1:1,stepY=rayY<0?-1:1;let sideX=(rayX<0?player.x-mx:mx+1-player.x)*deltaX,sideY=(rayY<0?player.y-my:my+1-player.y)*deltaY,side=0,guard=0;while(guard++<64){if(sideX<sideY){sideX+=deltaX;mx+=stepX;side=0}else{sideY+=deltaY;my+=stepY;side=1}if(mx<0||my<0||mx>=MAP_W||my>=MAP_H||map[my][mx])break}let dist=side===0?sideX-deltaX:sideY-deltaY;dist=Math.max(.001,dist);let wallX=side===0?player.y+dist*rayY:player.x+dist*rayX;wallX-=Math.floor(wallX);return{dist,side,wallX,tile:map[my]?.[mx]||1}}
  function wallColor(tile,side,u,v){
    const palettes={1:[77,91,87],2:[113,91,66],3:[68,91,98]};const base=palettes[tile]||palettes[1];let r=base[0],g=base[1],b=base[2];
    // Procedural panel seams, rivets, scuffs and hazard strips provide material detail without external textures.
    const panel=Math.floor(u*5),local=(u*5)%1;let factor=1;if(local<.035||v<.018||v>.985)factor=.49;if((Math.floor(v*8)%8===0)&&local>.05)factor*=.82;if((Math.floor(u*21)%7===0)&&Math.abs((v*8)%1-.14)<.025)factor*=1.5;
    const seam=(Math.floor(u*5)%5===0&&v>.11&&v<.88);if(seam)factor*=.75;
    const stripe=tile===2&&((Math.floor(u*14)%8===0)&&(v>.68&&v<.78));if(stripe){r=210;g=151;b=72;factor*=.82}
    const grain=(Math.sin(u*179+v*89)*Math.sin(v*173-u*43)+Math.sin((u+v)*313))*.025;factor*=1+grain;
    return `rgb(${Math.max(0,r*factor)},${Math.max(0,g*factor)},${Math.max(0,b*factor)})`;
  }
  function renderWorld(){
    const horizon=H*.47+Math.sin(player.bob)*player.moving*2.5, fogDist=12;
    const sky=ctx.createLinearGradient(0,0,0,horizon);sky.addColorStop(0,'#11191b');sky.addColorStop(.65,'#28302d');sky.addColorStop(1,'#4b483d');ctx.fillStyle=sky;ctx.fillRect(0,0,W,horizon);
    // High industrial ceiling ribs and amber work-lights recede toward the vanishing point.
    ctx.save();ctx.globalAlpha=.24;for(let i=0;i<9;i++){const y=horizon*(.12+i*.092);ctx.strokeStyle=i%3===0?'#d29a53':'#829087';ctx.lineWidth=Math.max(1,W/1000);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y*.82+horizon*.18);ctx.stroke()}ctx.restore();
    const floor=ctx.createLinearGradient(0,horizon,0,H);floor.addColorStop(0,'#343632');floor.addColorStop(.38,'#242928');floor.addColorStop(1,'#101718');ctx.fillStyle=floor;ctx.fillRect(0,horizon,W,H-horizon);
    // Perspective floor joints and hazard markings.
    ctx.save();ctx.lineWidth=Math.max(1,W/1200);ctx.globalAlpha=.2;ctx.strokeStyle='#a9a58a';
    for(let i=1;i<=12;i++){const z=i/12,y=horizon+(H-horizon)*z*z;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke()}
    const vanishX=W*.5;for(let i=-12;i<=12;i++){ctx.beginPath();ctx.moveTo(vanishX+i*W*.006,horizon);ctx.lineTo(vanishX+i*W*.13,H);ctx.stroke()}
    ctx.restore();
    const step=2,proj=(W/2)/Math.tan(FOV/2);for(let sx=0;sx<W;sx+=step){const camera=2*sx/W-1,ray=player.angle+Math.atan(camera*Math.tan(FOV/2)),hit=castRay(ray),perp=hit.dist*Math.cos(ray-player.angle),height=Math.min(H*3,proj/perp),top=horizon-height/2,bottom=top+height;
      for(let i=0;i<step&&sx+i<W;i++)zBuffer[sx+i]=perp;
      const shade=Math.max(.24,1-perp/19)*(hit.side===1?.76:1),fog=Math.min(.83,perp/fogDist*.52);const texU=hit.side===0?hit.wallX:hit.wallX;
      const bands=7;for(let band=0;band<bands;band++){const ty=band/bands,by=(band+1)/bands,mid=(ty+by)/2;ctx.fillStyle=wallColor(hit.tile,hit.side,texU,mid);ctx.globalAlpha=shade*(1-fog);ctx.fillRect(sx,top+height*ty,step+1,height/bands+1)}
      ctx.globalAlpha=1;if(fog>.03){ctx.fillStyle=`rgba(24,31,30,${fog})`;ctx.fillRect(sx,top,step+1,height)}
      if(hit.tile===1){const lamp=(Math.floor(hit.wallX*8)%8===2&&height>H*.16);if(lamp){ctx.fillStyle=`rgba(227,170,92,${Math.max(0,.32-perp*.02)})`;ctx.fillRect(sx,top+height*.13,step+1,Math.max(2,height*.025))}}
    }
    // A soft warm pool of light at the distant center and muzzle bloom.
    const glow=ctx.createRadialGradient(W*.52,horizon*.94,0,W*.52,horizon*.94,W*.3);glow.addColorStop(0,'rgba(204,149,82,.095)');glow.addColorStop(1,'rgba(204,149,82,0)');ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
    renderSprites(horizon,proj);
  }
  function renderSprites(horizon,proj){
    const sprites=[];for(const e of enemies)sprites.push({x:e.x,y:e.y,kind:'enemy',obj:e,dist:Math.hypot(e.x-player.x,e.y-player.y)});for(const p of pickups)sprites.push({x:p.x,y:p.y,kind:'pickup',obj:p,dist:Math.hypot(p.x-player.x,p.y-player.y)});
    sprites.sort((a,b)=>b.dist-a.dist);
    for(const s of sprites){const dx=s.x-player.x,dy=s.y-player.y,dist=Math.hypot(dx,dy),angle=Math.atan2(dy,dx)-player.angle,rel=Math.atan2(Math.sin(angle),Math.cos(angle));if(Math.abs(rel)>FOV*.75||dist<.2)continue;
      const depth=dist*Math.cos(rel),sx=W*.5+Math.tan(rel)*proj,scale=proj/depth,occ=zBuffer[Math.max(0,Math.min(W-1,Math.round(sx)))];if(depth>occ+.1)continue;
      if(s.kind==='enemy')drawEnemy(sx,horizon,scale,depth,s.obj);else drawPickup(sx,horizon,scale,depth,s.obj);
    }
    for(const p of particles){const dx=p.x-player.x,dy=p.y-player.y,dist=Math.hypot(dx,dy),rel=Math.atan2(Math.sin(Math.atan2(dy,dx)-player.angle),Math.cos(Math.atan2(dy,dx)-player.angle));if(Math.abs(rel)>FOV/2||dist<.1)continue;const z=dist*Math.cos(rel),sx=W*.5+Math.tan(rel)*proj;if(z>zBuffer[Math.max(0,Math.min(W-1,Math.round(sx)))])continue;const sy=horizon+proj*.14/z;ctx.globalAlpha=Math.min(1,p.life*3);ctx.fillStyle=p.type==='blood'?'#bd5548':p.type==='near'?'#f2bd62':'#f7d08a';ctx.beginPath();ctx.arc(sx,sy,Math.max(1,proj*.014/z),0,TAU);ctx.fill();ctx.globalAlpha=1}
  }
  function drawEnemy(x,horizon,scale,depth,e){
    const bob=Math.sin(e.move)*scale*.018, h=scale*(e.brute?1.32:1.18),w=h*.52,top=horizon-h*.79+bob,fade=Math.max(.35,1-depth/14);ctx.save();ctx.globalAlpha=fade;
    // Ground contact shadow.
    ctx.fillStyle='#090e0e88';ctx.beginPath();ctx.ellipse(x,horizon+scale*.16,w*.62,Math.max(2,scale*.065),0,0,TAU);ctx.fill();
    // Legs, armored torso, shoulders and helmet, all drawn as a crisp readable sprite.
    const legY=top+h*.66,legW=w*.24,legH=h*.32;ctx.fillStyle='#20292a';ctx.fillRect(x-w*.29,legY+bob*.3,legW,legH);ctx.fillRect(x+w*.05,legY-bob*.3,legW,legH);
    ctx.fillStyle='#121b1d';ctx.fillRect(x-w*.32,top+h*.91,legW*1.2,h*.08);ctx.fillRect(x+w*.02,top+h*.91,legW*1.2,h*.08);
    ctx.fillStyle=e.brute?'#51534a':'#394342';ctx.beginPath();ctx.moveTo(x-w*.32,top+h*.36);ctx.lineTo(x-w*.43,top+h*.42);ctx.lineTo(x-w*.34,top+h*.69);ctx.lineTo(x+w*.34,top+h*.69);ctx.lineTo(x+w*.43,top+h*.42);ctx.lineTo(x+w*.28,top+h*.36);ctx.closePath();ctx.fill();
    ctx.fillStyle='#1a2425';ctx.fillRect(x-w*.31,top+h*.45,w*.62,h*.075);ctx.fillStyle='#96734c';ctx.fillRect(x-w*.12,top+h*.48,w*.24,h*.035);
    ctx.fillStyle='#525b54';ctx.beginPath();ctx.ellipse(x,top+h*.31,w*.31,h*.23,0,0,TAU);ctx.fill();ctx.fillStyle='#252f30';ctx.fillRect(x-w*.27,top+h*.28,w*.54,h*.07);
    ctx.fillStyle='#11191a';ctx.fillRect(x-w*.19,top+h*.295,w*.38,h*.045);ctx.fillStyle='#e09a55';ctx.fillRect(x-w*.15,top+h*.31,w*.09,h*.018);ctx.fillRect(x+w*.06,top+h*.31,w*.09,h*.018);
    // Visible rifle and small hostile health pip.
    ctx.fillStyle='#171f20';ctx.fillRect(x+w*.16,top+h*.54,w*.52,h*.045);ctx.fillStyle='#8c765a';ctx.fillRect(x+w*.26,top+h*.525,w*.12,h*.075);
    if(e.hp<e.maxHp){ctx.fillStyle='#070c0dcc';ctx.fillRect(x-w*.4,top-8,w*.8,3);ctx.fillStyle=e.brute?'#d18857':'#d45d4e';ctx.fillRect(x-w*.4,top-8,w*.8*Math.max(0,e.hp/e.maxHp),3)}
    ctx.restore();
  }
  function drawPickup(x,horizon,scale,depth,p){const y=horizon+scale*.13+Math.sin(elapsed*3+p.phase)*scale*.012,size=Math.max(5,scale*.13),col=p.type==='med'?'#d66955':p.type==='armor'?'#8db2b0':'#d3a15d';ctx.save();ctx.shadowColor=col;ctx.shadowBlur=Math.min(18,size*.8);ctx.fillStyle='#111919';ctx.fillRect(x-size*.62,y-size*.62,size*1.24,size*1.24);ctx.strokeStyle=col;ctx.lineWidth=Math.max(1,size*.09);ctx.strokeRect(x-size*.62,y-size*.62,size*1.24,size*1.24);ctx.fillStyle=col;if(p.type==='med'){ctx.fillRect(x-size*.1,y-size*.37,size*.2,size*.74);ctx.fillRect(x-size*.37,y-size*.1,size*.74,size*.2)}else if(p.type==='armor'){ctx.beginPath();ctx.moveTo(x,y-size*.36);ctx.lineTo(x+size*.3,y-size*.2);ctx.lineTo(x+size*.24,y+size*.22);ctx.lineTo(x,y+size*.37);ctx.lineTo(x-size*.24,y+size*.22);ctx.lineTo(x-size*.3,y-size*.2);ctx.fill()}else{ctx.fillRect(x-size*.31,y-size*.25,size*.62,size*.12);ctx.fillRect(x-size*.31,y-size*.03,size*.62,size*.12);ctx.fillRect(x-size*.31,y+size*.19,size*.62,size*.12)}ctx.restore()}
  function drawWeapon(){
    const sway=Math.sin(player.bob)*player.moving*W*.008,recoil=player.recoil,baseY=H*.93+Math.abs(Math.sin(player.bob))*player.moving*H*.009+recoil*H*.045,cx=W*.5+sway;
    ctx.save();ctx.translate(cx,baseY);ctx.scale(W/960,H/540);ctx.translate(-480,-520);
    // Arms and gloves.
    ctx.fillStyle='#647064';ctx.beginPath();ctx.moveTo(307,470);ctx.lineTo(365,451);ctx.lineTo(411,504);ctx.lineTo(389,540);ctx.lineTo(310,540);ctx.closePath();ctx.fill();ctx.fillStyle='#242e2d';ctx.beginPath();ctx.moveTo(368,465);ctx.lineTo(410,458);ctx.lineTo(438,520);ctx.lineTo(419,540);ctx.lineTo(374,514);ctx.closePath();ctx.fill();
    // Main receiver and stock.
    ctx.fillStyle='#111719';ctx.beginPath();ctx.moveTo(389,457);ctx.lineTo(426,429);ctx.lineTo(540,421);ctx.lineTo(582,448);ctx.lineTo(576,510);ctx.lineTo(448,523);ctx.lineTo(412,501);ctx.closePath();ctx.fill();
    const metal=ctx.createLinearGradient(420,426,420,515);metal.addColorStop(0,'#72796d');metal.addColorStop(.18,'#424b47');metal.addColorStop(.56,'#252d2c');metal.addColorStop(1,'#131a1b');ctx.fillStyle=metal;ctx.beginPath();ctx.moveTo(424,439);ctx.lineTo(535,430);ctx.lineTo(563,450);ctx.lineTo(554,489);ctx.lineTo(447,502);ctx.lineTo(420,480);ctx.closePath();ctx.fill();
    ctx.fillStyle='#252c29';ctx.fillRect(474,419,136,12);ctx.fillStyle='#6a7064';ctx.fillRect(486,414,3,13);ctx.fillRect(515,414,3,13);ctx.fillRect(545,414,3,13);ctx.fillRect(574,414,3,13);
    ctx.fillStyle='#171d1e';ctx.beginPath();ctx.moveTo(575,443);ctx.lineTo(659,447);ctx.lineTo(662,459);ctx.lineTo(571,463);ctx.closePath();ctx.fill();ctx.fillStyle='#4a5149';ctx.fillRect(620,448,42,4);ctx.fillRect(640,444,3,13);
    ctx.fillStyle='#171c1c';ctx.beginPath();ctx.moveTo(464,487);ctx.lineTo(505,488);ctx.lineTo(510,540);ctx.lineTo(475,540);ctx.closePath();ctx.fill();ctx.fillStyle='#343b36';ctx.fillRect(476,496,25,4);ctx.fillRect(479,507,24,4);ctx.fillRect(481,518,24,4);
    ctx.fillStyle='#111718';ctx.beginPath();ctx.moveTo(416,473);ctx.lineTo(447,477);ctx.lineTo(447,502);ctx.lineTo(429,509);ctx.lineTo(413,494);ctx.closePath();ctx.fill();ctx.fillStyle='#a76e3e';ctx.fillRect(445,463,20,5);ctx.fillStyle='#9eaa93';ctx.font='bold 8px monospace';ctx.fillText('AR—09',500,471);
    // Trigger guard and glove hand.
    ctx.strokeStyle='#111718';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(522,488);ctx.quadraticCurveTo(546,518,568,489);ctx.stroke();ctx.fillStyle='#687365';ctx.beginPath();ctx.moveTo(534,495);ctx.lineTo(578,486);ctx.lineTo(603,501);ctx.lineTo(590,530);ctx.lineTo(550,532);ctx.closePath();ctx.fill();
    if(player.flash>0){const alpha=player.flash/.08;ctx.save();ctx.globalAlpha=alpha;ctx.translate(660,453);ctx.fillStyle='#ffd28a';ctx.shadowColor='#ff914d';ctx.shadowBlur=42;ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(35,-18);ctx.lineTo(25,-4);ctx.lineTo(53,0);ctx.lineTo(24,7);ctx.lineTo(35,22);ctx.closePath();ctx.fill();ctx.fillStyle='#fff0c4';ctx.beginPath();ctx.arc(0,0,8,0,TAU);ctx.fill();ctx.restore()}
    ctx.restore();
  }
  function render(){
    if(!map)buildMap();ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#131a1a';ctx.fillRect(0,0,W,H);renderWorld();drawWeapon();
    if(player.hurt>0){ctx.fillStyle=`rgba(186,54,43,${player.hurt*.18})`;ctx.fillRect(0,0,W,H)}
    const v=ctx.createRadialGradient(W/2,H/2,H*.22,W/2,H/2,H*.82);v.addColorStop(0,'rgba(0,0,0,0)');v.addColorStop(1,'rgba(3,7,8,.44)');ctx.fillStyle=v;ctx.fillRect(0,0,W,H);
  }
  function frame(now){const dt=Math.min(.04,(now-lastTime)/1000||0);lastTime=now;if(state==='playing')update(dt);else{elapsed+=dt;player.bob+=dt*.8}render();requestAnimationFrame(frame)}
  $('#deploy-button').addEventListener('click',startGame);$('#resume-button').addEventListener('click',resumeGame);$('#pause-button').addEventListener('click',pauseGame);$('#restart-button').addEventListener('click',startGame);$('#again-button').addEventListener('click',startGame);
  $('#settings-button').addEventListener('click',()=>ui.settings.classList.remove('hidden'));$('#settings-close').addEventListener('click',()=>ui.settings.classList.add('hidden'));$('#settings-done').addEventListener('click',()=>ui.settings.classList.add('hidden'));
  $('#sensitivity').addEventListener('input',e=>{sens=Number(e.target.value);$('#sensitivity-value').textContent=`${sens.toFixed(1)}×`});$('#volume').addEventListener('input',e=>{volume=Number(e.target.value);$('#volume-value').textContent=`${Math.round(volume*100)}%`});$('#quality').addEventListener('change',e=>{quality=Number(e.target.value);resize();showToast(`RENDER QUALITY // ${e.target.options[e.target.selectedIndex].text}`)});
  document.addEventListener('keydown',e=>{if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();keys[e.code]=true;if(e.repeat)return;if(e.code==='Escape'){if(state==='playing')pauseGame();else if(state==='paused')resumeGame()}if(e.code==='KeyR')reload();if(e.code==='KeyE')interact();if(e.code==='Digit1')switchWeapon(0);if(e.code==='Digit2')switchWeapon(1)});
  document.addEventListener('keyup',e=>{keys[e.code]=false});
  document.addEventListener('pointerlockchange',()=>{pointerLocked=document.pointerLockElement===canvas;if(state==='playing'&&!pointerLocked&&!useTouch)pauseGame()});
  document.addEventListener('mousemove',e=>{if(pointerLocked&&state==='playing')player.angle=(player.angle+e.movementX*.0022*sens+TAU)%TAU});
  canvas.addEventListener('mousedown',e=>{if(state==='playing'&&e.button===0){if(!pointerLocked&&!useTouch)canvas.requestPointerLock?.();fire()}});
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  $('#touch-fire').addEventListener('pointerdown',e=>{e.preventDefault();touchFire=true;fire()});window.addEventListener('pointerup',()=>touchFire=false);
  $('#touch-reload').addEventListener('click',reload);
  document.querySelectorAll('[data-move]').forEach(b=>{const on=e=>{e.preventDefault();b.classList.add('pressed')},off=e=>{e.preventDefault();b.classList.remove('pressed')};b.addEventListener('pointerdown',on);b.addEventListener('pointerup',off);b.addEventListener('pointercancel',off);b.addEventListener('pointerleave',off)});
  canvas.addEventListener('pointerdown',e=>{if(useTouch&&state==='playing'){aimTouch={x:e.clientX,y:e.clientY};canvas.setPointerCapture?.(e.pointerId)}});
  canvas.addEventListener('pointermove',e=>{if(useTouch&&aimTouch&&state==='playing'){const dx=e.clientX-aimTouch.x;player.angle=(player.angle+dx*.008*sens+TAU)%TAU;aimTouch={x:e.clientX,y:e.clientY}}});canvas.addEventListener('pointerup',()=>aimTouch=null);
  window.addEventListener('resize',resize);document.addEventListener('visibilitychange',()=>{if(document.hidden&&state==='playing')pauseGame()});
  buildMap();resize();if(useTouch)$('#mobile-controls').classList.add('visible');requestAnimationFrame(frame);
})();

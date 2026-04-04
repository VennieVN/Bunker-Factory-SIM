const CONVEYOR_LENGTH = 800; // px
const SCAN_X = 400; // midpoint
const TYPES = ['chip', 'heatsink', 'monitor'];
const ITEM_SPACING = 120; // px
const REPAIR_SPACING = 100; // px

// State
let stats = { total: 0, passed: 0, failed: 0, repaired: 0 };
let currentDefectProb = 0.2;
let spawnIntervalTime = 3000;
let travelSpeed = 4000; // ms to cross full conveyor
let spawnTimer = null;

let items = [];
let scannerBusy = false;
let repairBusy = false;
let lastTime = 0;

// DOM Elements
const track = document.querySelector('.conveyor-belt');
const laser = document.getElementById('laser');
const welder = document.querySelector('.welder-arm');
const elTotal = document.getElementById('stat-total');
const elPassed = document.getElementById('stat-passed');
const elFailed = document.getElementById('stat-failed');
const elRepaired = document.getElementById('stat-repaired');
const elYield = document.getElementById('stat-yield');

// Controls
const ctrlSpeed = document.getElementById('ctrl-speed');
const ctrlSpawn = document.getElementById('ctrl-spawn');
const ctrlDefect = document.getElementById('ctrl-defect');

function updateHUD() {
  elTotal.innerText = stats.total;
  elPassed.innerText = stats.passed;
  elFailed.innerText = stats.failed;
  if (elRepaired) elRepaired.innerText = stats.repaired;
  
  const activeProcessing = stats.passed + stats.failed;
  const yieldRate = activeProcessing === 0 ? 100 : Math.round((stats.passed / activeProcessing) * 100);
  
  elYield.innerText = `${yieldRate}%`;
  elYield.style.color = yieldRate >= 80 ? 'var(--success)' : 'var(--danger)';
}

function spawnItem() {
  const type = TYPES[Math.floor(Math.random() * TYPES.length)];
  const itemEl = document.createElement('div');
  itemEl.className = 'item-container';
  
  // Disable CSS transition so our JS loop can smoothly manipulate transform
  itemEl.style.transition = 'none';
  
  const carrier = document.createElement('div');
  carrier.className = 'robotic-carrier';
  
  const part = document.createElement('div');
  part.className = `part ${type}`;
  part.innerText = type.toUpperCase();

  const icon = document.createElement('div');
  icon.className = 'status-icon';
  
  itemEl.appendChild(carrier);
  itemEl.appendChild(part);
  itemEl.appendChild(icon);
  track.appendChild(itemEl);

  stats.total++;
  updateHUD();

  items.push({
    el: itemEl,
    part: part,
    icon: icon,
    type: type,
    x: -100, // enter from the left
    y: 0,
    state: 'main',
    scanned: false,
    timer: 0
  });
}

function startScan(item) {
  item.state = 'scanning';
  scannerBusy = true;
  item.timer = 500; // scanning takes 0.5s (much faster now)
  laser.classList.add('active');
  
  // Repaired items pass 100% of the time, otherwise random logic
  item.isDefective = item.repaired ? false : (Math.random() < currentDefectProb);
  if (item.isDefective) laser.classList.add('fail');
}

function finishScan(item) {
  laser.classList.remove('active', 'fail');
  scannerBusy = false;

  if (item.isDefective) {
    stats.failed++;
    item.part.classList.add('defective');
    item.icon.innerText = '❌';
    item.icon.style.textShadow = '0 0 10px var(--danger)';
    item.icon.classList.add('show');
    item.state = 'repair_forward'; 
  } else {
    stats.passed++;
    item.icon.innerText = '✅';
    item.icon.style.textShadow = '0 0 10px var(--success)';
    item.icon.classList.add('show');
    item.scanned = true;
    item.state = 'main';
  }
  updateHUD();
}

function startRepair(item) {
  item.state = 'repairing';
  repairBusy = true;
  item.timer = 2000;
  welder.classList.add('active');
  item.icon.innerText = '🔄';
  item.icon.style.textShadow = '0 0 10px #ffaa00';
}

function finishRepair(item) {
  welder.classList.remove('active');
  repairBusy = false;
  stats.repaired++;
  stats.failed--;
  item.part.classList.remove('defective');
  item.icon.classList.remove('show');
  item.state = 'repair_x2';
  item.repaired = true; // Mark as repaired so it passes next scan
  updateHUD();
}

function gameLoop(time) {
  if (!lastTime) {
    lastTime = time;
    requestAnimationFrame(gameLoop);
    return;
  }
  const dt = time - lastTime;
  lastTime = time;

  // Max cap dt to prevent massive jumps if tab was inactive
  const safeDt = Math.min(dt, 100); 
  const speed = 800 / travelSpeed; // px per ms
  const moveAmt = speed * safeDt;

  // Elements on y=0 moving right, plus merging items at x=200
  const mainLine = items.filter(i => ['main', 'scanning', 'repair_forward', 'repair_y2'].includes(i.state))
                        .sort((a, b) => b.x - a.x);
  
  for (let i = 0; i < mainLine.length; i++) {
    const item = mainLine[i];
    const ahead = i > 0 ? mainLine[i-1] : null;
    
    if (item.state === 'main' || item.state === 'repair_forward') {
      let max_x = CONVEYOR_LENGTH + 200;
      if (ahead) {
        max_x = Math.min(max_x, ahead.x - ITEM_SPACING);
      }
      
      if (item.state === 'main' && !item.scanned) {
        max_x = Math.min(max_x, SCAN_X);
      }

      if (item.state === 'repair_forward') {
        max_x = Math.min(max_x, 520);
      }

      // Priority Yield: Force a gap for items waiting to merge into the main line
      const waitingToMerge = items.some(i => i.state === 'repair_wait_merge');
      if (waitingToMerge && item.x <= 80) {
        max_x = Math.min(max_x, 80);
      }

      let new_x = item.x + moveAmt;
      if (new_x >= max_x) {
        // Prevent snapping backward during dynamic bounds changes
        new_x = Math.max(item.x, max_x);
        
        // Ensure repair queue has space before initiating another scan
        const repairQueueBlocked = items.some(r => ['repair_forward', 'repair_y1', 'repair_x1'].includes(r.state) && r.x > SCAN_X - 60);
        
        // Check if we hit the scan position and we're ready for it
        if (item.state === 'main' && new_x === SCAN_X && !item.scanned && !scannerBusy && !repairQueueBlocked) {
          startScan(item);
        } else if (item.state === 'repair_forward' && new_x === 520) {
          const dropZoneClear = !items.some(r => ['repair_y1', 'repair_x1'].includes(r.state) && r.x >= 520 - 10);
          if (dropZoneClear) {
            item.state = 'repair_y1';
          }
        }
      }
      item.x = new_x;

      if (item.x > CONVEYOR_LENGTH + 100) {
        item.state = 'done';
      }
    } else if (item.state === 'scanning') {
      item.timer -= safeDt;
      if (item.timer <= 0) {
        finishScan(item);
      }
    }
  }

  // --- Repair Belt Collision Group ---
  // Elements moving along repair route (leftward)
  const repairLine = items.filter(i => ['repair_x1', 'repairing', 'repair_x2', 'repair_wait_merge'].includes(i.state))
                          .sort((a, b) => a.x - b.x); // ascending, smaller X is ahead (closer to merge)

  for (let i = 0; i < repairLine.length; i++) {
    const item = repairLine[i];
    const ahead = i > 0 ? repairLine[i-1] : null;

    let min_x = 200; // end of repair track horizontal
    if (ahead) {
      min_x = Math.max(min_x, ahead.x + REPAIR_SPACING);
    }

    if (item.state === 'repair_x1') {
      let target_x = Math.max(min_x, 420);
      let new_x = item.x - moveAmt;
      if (new_x <= target_x) {
        // Prevent snapping back if it was already past target_x implicitly
        new_x = Math.min(item.x, target_x);
        // Proceed to repair if not busy AND there isn't an item queued slightly ahead of 420 obstructing us
        if (new_x === 420 && !repairBusy && (ahead === null || ahead.x < 420 - REPAIR_SPACING)) {
          startRepair(item);
        }
      }
      item.x = new_x;
    } else if (item.state === 'repairing') {
      item.timer -= safeDt;
      if (item.timer <= 0) {
        finishRepair(item);
      }
    } else if (item.state === 'repair_x2') {
      let target_x = Math.max(min_x, 200);
      let new_x = item.x - moveAmt;
      if (new_x <= target_x) {
        new_x = Math.min(item.x, target_x);
        if (new_x === 200) {
          item.state = 'repair_wait_merge';
        }
      }
      item.x = new_x;
    } else if (item.state === 'repair_wait_merge') {
      // Wait until main belt at exactly x=200 has clearance
      let clear = true;
      for (let m of mainLine) {
        // Check if a mainline item is physically occupying the merge zone
        if (m.x > 140 && m.x < 260) {
          clear = false; 
          break;
        }
      }
      if (clear) {
        item.state = 'repair_y2';
      }
    }
  }

  // --- Vertical Transitions ---
  items.forEach(item => {
    if (item.state === 'repair_y1') {
      item.y += moveAmt;
      if (item.y >= 100) {
        item.y = 100;
        item.state = 'repair_x1';
      }
    } else if (item.state === 'repair_y2') {
      item.y -= moveAmt;
      if (item.y <= 0) {
        item.y = 0;
        item.scanned = false; // requires rescan!
        item.state = 'main';
      }
    }
  });

  // Apply transforms and cleanup
  items = items.filter(item => {
    if (item.state === 'done') {
      item.el.remove();
      return false;
    }
    item.el.style.transform = `translate(${item.x}px, ${item.y}px)`;
    return true;
  });

  requestAnimationFrame(gameLoop);
}

function updateSimulationSettings() {
  const speedVal = parseInt(ctrlSpeed.value);
  travelSpeed = 7000 - (speedVal * 1000);
  document.getElementById('val-speed').innerText = speedVal;
  
  // Keep the track lines scrolling at an equivalent visual speed
  document.querySelector('.conveyor-belt .track').style.animationDuration = `${travelSpeed / 2000}s`;
  const repairTrackElem = document.querySelector('.repair-belt .track');
  if (repairTrackElem) repairTrackElem.style.animationDuration = `${travelSpeed / 2000}s`;

  const spawnVal = parseInt(ctrlSpawn.value);
  spawnIntervalTime = 6000 - (spawnVal * 1000);
  document.getElementById('val-spawn').innerText = spawnVal;

  currentDefectProb = parseInt(ctrlDefect.value) / 100;
  document.getElementById('val-defect').innerText = `${ctrlDefect.value}%`;

  clearInterval(spawnTimer);
  spawnTimer = setInterval(spawnItem, spawnIntervalTime);
}

[ctrlSpeed, ctrlSpawn, ctrlDefect].forEach(ctrl => {
  ctrl.addEventListener('input', updateSimulationSettings);
});

updateHUD();
updateSimulationSettings();
setTimeout(spawnItem, 1000);
requestAnimationFrame(gameLoop);

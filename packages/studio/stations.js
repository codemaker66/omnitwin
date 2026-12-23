export const views={
 "grand-hall": [
  {
   "label": "Chandeliers",
   "station": "sweep 14",
   "u": 0.258,
   "sign": 1,
   "pitch": 45,
   "vfov": 65,
   "left": -102.5,
   "right": 85.8,
   "down": -62,
   "up": 79,
   "id": "grand-hall-1",
   "type": "photo",
   "normal": [
    -0.0143233,
    0.9996704,
    -0.021304
   ],
   "inclination": 1.4711032708604306,
   "yaw": 16.9
  },
  {
   "label": "Fireplace",
   "station": "sweep 44",
   "u": 0.405,
   "sign": 1,
   "pitch": 10,
   "vfov": 54,
   "left": -171.4,
   "right": 50,
   "down": -62,
   "up": 79,
   "id": "grand-hall-2",
   "type": "photo",
   "normal": [
    0.0167624,
    0.9997942,
    -0.0114308
   ],
   "inclination": 1.1624325539466018
  }
 ],
 "foyer": [
  {
   "label": "Carved benches",
   "station": "sweep 86",
   "u": 0.805,
   "sign": 1,
   "pitch": 4,
   "vfov": 65,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "foyer-1",
   "type": "photo",
   "normal": [
    0.0327307,
    0.9994107,
    0.0103383
   ],
   "inclination": 1.967103361668235
  },
  {
   "label": "Foot of the stair",
   "station": "sweep 82",
   "u": 0.467,
   "sign": 1,
   "pitch": 12,
   "vfov": 74,
   "left": -164.4,
   "right": 172.7,
   "down": -62,
   "up": 79,
   "id": "foyer-2",
   "type": "photo",
   "normal": [
    -0.0102756,
    0.9996926,
    0.0225629
   ],
   "inclination": 1.4206944622719193,
   "yaw": 2.2
  }
 ],
 "stairs": [
  {
   "label": "Half landing",
   "station": "sweep 81",
   // The E57 frame reads right to left. Register sweep 81's bearing and
   // vertical against the matching balustrade, portraits and door frames.
   "source": "stairs-080",
   "u": 0.766894,
   "normal": [0.00676736, 0.99997691, -0.0006201],
   "inclination": 0.38937,
   "sign": -1,
   "pitch": 14,
   "vfov": 68,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "stairs-1",
   "type": "photo"
  },
  {
   "label": "Upper landing",
   "station": "sweep 76",
   "u": 0.36,
   "sign": 1,
   "pitch": 9,
   "vfov": 66,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "stairs-2",
   "type": "photo",
   "normal": [
    -0.0330733,
    0.9990653,
    -0.0278348
   ],
   "inclination": 2.47746532819656
  }
 ],
 "saloon": [
  {
   "label": "Marble fireplace",
   "station": "sweep 72",
   "u": 0.686,
   "sign": 1,
   "pitch": 2,
   "vfov": 39,
   "left": -35.3,
   "right": 35.4,
   "down": -62,
   "up": 79,
   "id": "saloon-1",
   "type": "photo",
   "normal": [
    -0.0062475,
    0.9997883,
    -0.0196021
   ],
   "inclination": 1.1789780545403146
  },
  {
   "label": "Leaded windows",
   "station": "sweep 68",
   "u": 0.856,
   "sign": 1,
   "pitch": 16,
   "vfov": 35,
   "left": -35.3,
   "right": 35.4,
   "down": -62,
   "up": 79,
   "id": "saloon-2",
   "type": "photo",
   "normal": [
    0.0066101,
    0.999952,
    0.0072337
   ],
   "inclination": 0.5613839424395671
  }
 ],
 // World-aligned E57 frames, one per physical station. The central arch
 // retains the registered vertical from the original view. The last two
 // stations are above the steps on the raised floor.
 "robert-adam": [
  {
   "label": "Central arch",
   "station": "sweep 104",
   "source": "robert-adam-103",
   "u": 0.2433094,
   "sign": -1,
   "pitch": 6,
   "vfov": 62,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-1",
   "type": "photo",
   "normal": [
    -0.00797404,
    0.9999669,
    0.0016148
   ],
   "inclination": 0.46616
  },
  {
   "label": "Fluted columns",
   "station": "sweep 112",
   "source": "robert-adam-111",
   "u": 0.339,
   "sign": -1,
   "pitch": 5,
   "vfov": 66,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-2",
   "type": "photo"
  },
  {
   "label": "Lobby doors",
   "station": "sweep 97",
   "source": "robert-adam-096",
   "u": 0.016,
   "sign": -1,
   "pitch": 1,
   "vfov": 65,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-3",
   "type": "photo"
  },
  {
   "label": "West window",
   "station": "sweep 108",
   "source": "robert-adam-107",
   "u": 0.746,
   "sign": -1,
   "pitch": -1,
   "vfov": 64,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-4",
   "type": "photo"
  },
  {
   "label": "Chandelier",
   "station": "sweep 102",
   "source": "robert-adam-101",
   "u": 0.007,
   "sign": -1,
   "pitch": 10,
   "vfov": 60,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-5",
   "type": "photo"
  },
  {
   "label": "Foot of steps",
   "station": "sweep 99",
   "source": "robert-adam-098",
   "u": 0.308,
   "sign": -1,
   "pitch": -7,
   "vfov": 73,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-6",
   "type": "photo"
  },
  {
   "label": "Top of steps",
   "station": "sweep 113",
   "source": "robert-adam-112",
   "u": 0.75,
   "sign": -1,
   "pitch": -7,
   "vfov": 66,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-7",
   "type": "photo"
  },
  {
   "label": "Upper room",
   "station": "sweep 118",
   "source": "robert-adam-117",
   "u": 0.853,
   "sign": -1,
   "pitch": -3,
   "vfov": 65,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "robert-adam-8",
   "type": "photo"
  }
 ],
 // Level 8K E57 scans 131 and 134 use zero-based file numbers.
 // Their horizontal coordinate is (0.625 − sweep U) modulo one.
 "reception": [
  {
   "label": "Glazed doors",
   "station": "sweep 132",
   "source": "reception-131",
   "u": 0.74,
   "sign": -1,
   "pitch": -1,
   "vfov": 64,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "reception-1",
   "type": "photo"
  },
  {
   "label": "Window end",
   "station": "sweep 135",
   "source": "reception-134",
   "u": 0.641,
   "sign": -1,
   "pitch": 0,
   "vfov": 60,
   "left": -180,
   "right": 180,
   "down": -62,
   "up": 79,
   "id": "reception-2",
   "type": "photo"
  }
 ],
 "north": [
  {
   "label": "Window end",
   "station": "pose 44",
   "u": 0.4861111111111111,
   "sign": 1,
   "pitch": -4,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "north-1",
   "type": "splat"
  },
  {
   "label": "Reverse view",
   "station": "pose 307",
   "u": 0.025000000000000022,
   "sign": 1,
   "pitch": -4,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "north-2",
   "type": "splat"
  }
 ],
 "south": [
  {
   "label": "Window end",
   "station": "pose 2198",
   "u": 0.525,
   "sign": 1,
   "pitch": -6,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "south-1",
   "type": "splat"
  },
  {
   "label": "Reverse view",
   "station": "pose 1549",
   "u": 0.9888888888888889,
   "sign": 1,
   "pitch": -5,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "south-2",
   "type": "splat"
  }
 ],
 "lady": [
  {
   "label": "Dressing table",
   "station": "pose 556",
   "u": 0.6,
   "sign": 1,
   "pitch": -1,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "lady-1",
   "type": "splat"
  },
  {
   "label": "Flowers",
   "station": "pose 1447",
   "u": 0.6833333333333333,
   "sign": 1,
   "pitch": -4,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "lady-2",
   "type": "splat"
  }
 ],
 "deacon": [
  {
   "label": "The table",
   "station": "pose 1101",
   "u": 0.6277777777777778,
   "sign": 1,
   "pitch": -3,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "deacon-1",
   "type": "splat"
  },
  {
   "label": "Fireplace",
   "station": "pose 682",
   "u": 0.24444444444444446,
   "sign": 1,
   "pitch": -4,
   "vfov": 67,
   "left": -180,
   "right": 180,
   "down": -78,
   "up": 81,
   "id": "deacon-2",
   "type": "splat"
  }
 ]
}

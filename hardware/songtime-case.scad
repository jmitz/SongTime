// SongTime case for the Raspberry Pi Zero 2 W, with a recessed power button
// in the right end wall.
//
// Parts (print one of each):
//   base - tray that holds the Pi, with the button pocket in its right end
//   lid  - top plate with vents and the screw pillars
//
// Hardware:
//   4 x M2.5 x 12 mm pan head screws (from below, through the base, the Pi
//       and into the lid pillars; they cut their own thread)
//   1 x panel-mount momentary push button: 6.62 mm thread, 3/8" nut,
//       9.5 mm body/collar, 12.15 mm from the collar shoulder to the top,
//       14.8 mm from the shoulder to the end of the contacts
//   2 wires to GPIO3 (physical pin 5) and GND (physical pin 6)
//
// Pi config (/boot/firmware/config.txt):
//   dtoverlay=gpio-shutdown,gpio_pin=3,active_low=1,gpio_pull=up,debounce=1000
//
// The button mounts from the inside: the collar sits against the inside of
// the end wall and the nut is held in a hex trap at the bottom of the pocket,
// so you thread the button in from inside and no wrench is needed.
//
// Set `part` below, then F6 and File > Export > STL.
// "print" lays out both parts in their print orientation, no supports.

part = "assembly"; // [assembly, print, base, lid]

/* [Board: Pi Zero 2 W] */
board_l = 65;
board_w = 30;
board_t = 1.4;
board_r = 3;
hole_inset = 3.5;
// Measured from the board's lower-left corner
// (USB ports on the bottom edge, SD card on the left edge).
usb_x = 41.4;   // USB data: gadget networking to Rainier (10.12.194.1)
pwr_x = 54.0;   // USB power
sd_y = 16.9;

/* [Case] */
wall = 2;
floor_t = 2.5;
lid_t = 2.5;
clear = 0.5;        // gap between the board and the walls
standoff_h = 3;     // space under the board
top_clear = 10;     // board top to lid underside
bay_l = 22;         // free space between the board and the button wall
corner_r = 3;
lip_h = 2;          // locating lip on the lid
lip_t = 1.2;
lip_gap = 0.25;

/* [Ports] */
usb_w = 10.5;
usb_h = 7.5;
port_z = 1.6;       // port centre height above the board top
sd_w = 13;

/* [Screws: M2.5] */
screw_clear_d = 2.8;
screw_pilot_d = 2.2;
screw_head_d = 5.4;
screw_head_h = 1.8;
standoff_d = 5.5;
pillar_d = 5.5;

/* [Button] */
btn_thread_d = 6.62;
btn_body_d = 9.5;        // collar / body below the shoulder
btn_above = 12.15;       // shoulder to top of the button
btn_below = 14.8;        // shoulder to end of the contacts
nut_af = 9.525;          // 3/8" across flats
nut_h = 2.4;             // measure your nut and set this
nut_gap = 0.3;
web_t = 2;               // wall the button clamps on
recess = 1.0;            // button top sits this far inside the end face
pocket_d = 12;           // finger opening

/* [Text] */
label = "SongTime";
label_size = 6;
engrave = 0.6;

$fn = 64;

// ---- Derived ----
plate_t = web_t + nut_h;                       // web plus nut trap
pocket_depth = btn_above - plate_t + recess;   // end face to nut trap
end_t = pocket_depth + plate_t;                // thickness of the button wall

L = bx_() + board_l + bay_l + end_t;
W = 2 * wall + 2 * clear + board_w;
function bx_() = wall + clear;
bx = bx_();
by = wall + clear;
board_z = floor_t + standoff_h;
pcb_top = board_z + board_t;
lid_z = pcb_top + top_clear;       // lid underside = top of the base walls
port_zc = pcb_top + port_z;

// Button axis: centred between the floor and the lid lip.
btn_zmin = floor_t + btn_body_d / 2 + 0.5;
btn_zmax = lid_z - lip_h - 0.3 - btn_body_d / 2;
btn_z = (btn_zmin + btn_zmax) / 2;
btn_y = W / 2;
nut_corner_d = (nut_af + nut_gap) / cos(30);
wall_x0 = L - end_t;               // inside face of the button wall

holes = [
  [hole_inset, hole_inset],
  [board_l - hole_inset, hole_inset],
  [hole_inset, board_w - hole_inset],
  [board_l - hole_inset, board_w - hole_inset]
];

assert(btn_zmin <= btn_zmax, "Case too low for the button body: increase top_clear.");
assert(btn_z - pocket_d / 2 >= 1.5 && btn_z + pocket_d / 2 <= lid_z - 1.5,
       "Button pocket doesn't fit in the end wall: increase top_clear.");
assert(pocket_d > nut_corner_d, "pocket_d must be wider than the nut so the nut can drop in.");
assert(bay_l >= btn_below, "bay_l is shorter than the button body.");

// ---- Helpers ----
module rrect(size, r, h) {
  // Rounded rectangle from [0,0] to size, extruded h.
  hull() for (x = [r, size[0] - r], y = [r, size[1] - r])
    translate([x, y, 0]) cylinder(r = r, h = h);
}

module slot_y(w, h, depth, r = 1) {
  // Rounded opening through a wall that faces -y; centred on x and z.
  rotate([-90, 0, 0]) linear_extrude(depth)
    offset(r = r) square([w - 2 * r, h - 2 * r], center = true);
}

module slot_x(w, h, depth, r = 1) {
  // Same, through a wall that faces -x; centred on y and z.
  rotate([0, 90, 0]) rotate([0, 0, 90]) linear_extrude(depth)
    offset(r = r) square([w - 2 * r, h - 2 * r], center = true);
}

module along_x(d, len) {
  // Cylinder on the button axis direction, starting at x = 0.
  rotate([0, 90, 0]) cylinder(d = d, h = len);
}

// ---- Base ----
module base() {
  difference() {
    union() {
      difference() {
        rrect([L, W], corner_r, lid_z);
        translate([wall, wall, floor_t])
          rrect([wall_x0 - wall, W - 2 * wall], max(corner_r - wall, 0.5), lid_z);
      }
      for (h = holes)
        translate([bx + h[0], by + h[1], 0])
          cylinder(d = standoff_d, h = board_z);
    }
    // Screw holes and head counterbores from below
    for (h = holes) translate([bx + h[0], by + h[1], 0]) {
      translate([0, 0, -1]) cylinder(d = screw_clear_d, h = board_z + 2);
      translate([0, 0, -1]) cylinder(d = screw_head_d, h = screw_head_h + 1);
    }
    // USB data and power ports
    translate([bx + usb_x, -1, port_zc]) slot_y(usb_w, usb_h, wall + 2);
    translate([bx + pwr_x, -1, port_zc]) slot_y(usb_w, usb_h, wall + 2);
    // SD card slot and a fingernail scoop on the left wall
    translate([-1, by + sd_y, pcb_top + 1.25]) slot_x(sd_w, 3.5, wall + 2, 0.8);
    translate([0, by + sd_y, pcb_top + 1.25]) resize([3, 18, 9]) sphere(d = 10);
    // Button: finger pocket, nut trap, thread hole
    translate([0, btn_y, btn_z]) {
      translate([L - pocket_depth, 0, 0]) along_x(pocket_d, pocket_depth + 1);
      // Hex with a corner on top so it prints without support
      translate([L - pocket_depth - nut_h, 0, 0])
        rotate([0, 90, 0]) rotate([0, 0, 0]) cylinder(d = nut_corner_d, h = nut_h + 0.01, $fn = 6);
      translate([wall_x0 - 1, 0, 0]) along_x(btn_thread_d + 0.4, end_t);
      // Soft edge on the pocket mouth
      translate([L - 0.8, 0, 0]) rotate([0, 90, 0]) cylinder(d1 = pocket_d, d2 = pocket_d + 2, h = 0.81);
    }
  }
}

// ---- Lid (modelled with its underside at z = 0) ----
module lid() {
  vent_x = [for (i = [0 : 6]) bx + 20 + i * 4.5];
  inner_l = wall_x0 - wall;
  difference() {
    union() {
      rrect([L, W], corner_r, lid_t);
      // Locating lip
      translate([0, 0, -lip_h]) difference() {
        translate([wall + lip_gap, wall + lip_gap, 0])
          rrect([inner_l - 2 * lip_gap, W - 2 * (wall + lip_gap)], 1, lip_h);
        translate([wall + lip_gap + lip_t, wall + lip_gap + lip_t, -1])
          rrect([inner_l - 2 * (lip_gap + lip_t), W - 2 * (wall + lip_gap + lip_t)], 0.5, lip_h + 2);
      }
      // Pillars that clamp the board
      for (h = holes)
        translate([bx + h[0], by + h[1], -top_clear])
          cylinder(d = pillar_d, h = top_clear);
    }
    // Screw pilot holes (stop 1 mm under the top surface)
    for (h = holes)
      translate([bx + h[0], by + h[1], -top_clear - 1])
        cylinder(d = screw_pilot_d, h = top_clear + lid_t);
    // Vents over the processor
    for (x = vent_x)
      translate([x, by + 13, -1]) hull() {
        cylinder(d = 2, h = lid_t + 2);
        translate([0, 13, 0]) cylinder(d = 2, h = lid_t + 2);
      }
    // Label along the length, in front of the vents
    translate([bx + 33.5, by + 6, lid_t - engrave])
      linear_extrude(engrave + 1)
        text(label, size = label_size, halign = "center", valign = "center",
             font = "Liberation Sans:style=Bold");
  }
}

// ---- Stand-ins for the assembly view ----
module board() {
  color("seagreen") difference() {
    rrect([board_l, board_w], board_r, board_t);
    for (h = holes) translate([h[0], h[1], -1]) cylinder(d = 2.75, h = board_t + 2);
  }
}

module button() {
  // Shoulder at x = 0, top toward +x.
  color("dimgray") {
    along_x(btn_thread_d, btn_above);
    mirror([1, 0, 0]) along_x(btn_body_d, btn_below);
  }
  color("silver") translate([web_t, 0, 0]) rotate([0, 90, 0]) cylinder(d = nut_af / cos(30), h = nut_h, $fn = 6);
}

// ---- Layouts ----
module assembly() {
  color("gainsboro") base();
  translate([bx, by, board_z]) board();
  translate([wall_x0, btn_y, btn_z]) button();
  color("lightsteelblue", 0.6) translate([0, 0, lid_z]) lid();
}

module print_layout() {
  base();
  // Lid upside down, top face on the bed
  translate([0, 2 * W + 10, lid_t]) rotate([180, 0, 0]) lid();
}

if (part == "assembly") assembly();
else if (part == "print") print_layout();
else if (part == "base") base();
else if (part == "lid") translate([0, W, lid_t]) rotate([180, 0, 0]) lid();

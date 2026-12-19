---
name: paint-draw
description: Draws any image live in Microsoft Paint on Windows with thousands of real mouse strokes, fast and close to the original (photos, portraits, animals, landscapes, objects, pencil drawings, paintings, cartoons, logos). Give it a picture file and it plans the strokes by itself, previews them, draws them in about 5 minutes, then compares the canvas with the picture and repairs it. It can also draw by hand from imagination. Use this skill whenever the user says "open Paint and draw", "draw this picture/photo/image in Paint", "draw it in MS Paint", "copy this in Paint", "draw like you did with the eyes", gives an image and asks to see it drawn, asks to watch a drawing happen live, or wants a sketch, portrait or shading done by mouse in Paint, even if they only say "draw something". Not for generating image files, SVGs, diagrams or website graphics.
---

# Drawing in Microsoft Paint

**Give this skill any image and it draws that image in Paint**: a photo, a portrait, a pencil drawing, a painting, a cartoon, a logo. A planner turns the picture into thousands of brush strokes by itself, shows you the result before anything is drawn, draws it live in about 5 minutes, then compares the real canvas with the picture and repairs what is off. It can also draw things from imagination, by hand.

You can't draw well by moving a mouse and hoping. What works is being the artist offline and the hand in Paint:

1. **Work out the picture** as arrays and curves in Python, where you can measure, smooth and look.
2. **Turn it into a plan**: an ordered list of brush strokes, each with a width and a colour.
3. **Simulate the plan** into a PNG and look at it. Fix the plan until the preview is the drawing you want.
4. **Replay the plan in Paint** with the real mouse. The preview copies Paint's round brush: 94 % of the pixels of a real finished drawing come out exactly the same ([A12](#a12-paints-round-brush-pixel-for-pixel)).
5. **Look at the real canvas, plan a second pass for what is still wrong, and draw that.**

Nothing is ever pasted in; every mark is a mouse stroke. The method comes from one real drawing, made on 19 December 2026: a pencil picture of two eyes over a ledge, with hair and fingers. 6,465 strokes, about 6 minutes of drawing, 22 minutes from the request to the finish. The planner for any picture (`picture.py`) was built from that method afterwards and tested on seven very different pictures by computing what Paint would show; [Part F](#part-f-what-was-proven-and-what-wasnt) says what has and hasn't been seen in Paint.

**The quality bar**, in [examples/eyes/result.jpg](examples/eyes/result.jpg), and in words if you can't open it: two calm, wet-looking eyes looking straight out over a thin ledge. Near-black pupils with one small white reflection each; irises with fine rays, pale at the bottom and shaded under the lid; long lashes that sweep up and out in uneven clumps. Skin in soft greys that fade into untouched white paper. Long dark locks made of separate strands with pale shine between them. Fingers curled over the ledge with clean outlines and rounded shading. From arm's length it passes for graphite; close up you see strokes, not pixels or filters.

## How to use this file

This file is complete. It holds everything learned, and the working code is at the end, so it is enough by itself.

- **There is a picture to draw**: do [the workflow for any picture](#the-workflow-for-any-picture). You need nothing else from this file unless something goes wrong.
- **No picture, or a part that should be drawn by hand**: do [the workflow by hand](#the-workflow-by-hand), and read Part B and the matching section of Part C before planning.
- **Asked for these same eyes again**: go to [Part D](#part-d-this-exact-artwork).
- **Something looks wrong in Paint**: [Part E](#part-e-what-failed-and-what-fixed-it).
- `K` below is this skill's folder. Work in a scratch folder, not in `K`.
- **If `K/scripts` is missing**, make it from this file. Run this in the folder that holds SKILL.md; it writes every script in [the appendix](#appendix-the-code) to its place:

```bash
py -3.12 -c "import re,os,sys;s=open(sys.argv[1],encoding='utf8').read();[(os.makedirs(os.path.dirname(p),exist_ok=True),open(p,'w',encoding='utf8',newline='\n').write(c+'\n')) for p,c in re.findall(r'<!-- file: (\S+) -->\n~~~python\n(.*?)\n~~~',s,re.S)]" SKILL.md
```

| Part | Holds | Belongs to |
| --- | --- | --- |
| [The workflow for any picture](#the-workflow-for-any-picture) | Image in, drawing out: six steps, with commands, for Claude and Vormir | **Universal** |
| [The workflow by hand](#the-workflow-by-hand) | Planning strokes yourself: from imagination, or extra work on a focal part | **Universal** |
| [A. Universal MS Paint techniques](#part-a-universal-ms-paint-techniques) | Tools, coordinates, mouse, size, colour, timing, guards, how the planner and the brush work | **Universal** |
| [B. Reusable artistic principles](#part-b-reusable-artistic-principles) | Breaking down, tone, line, colour, order, variation, judging | **Universal** |
| [C. Subject-specific techniques](#part-c-subject-specific-techniques) | Eyes, lashes, brows, hair, fur, hands, skin, and new subjects | The subject |
| [D. This exact artwork](#part-d-this-exact-artwork) | Every coordinate, colour, width, count and time | Only the eyes |
| [E. What failed](#part-e-what-failed-and-what-fixed-it) | Every wrong turn, its cause and its fix | Every drawing |
| [F. Proven or not](#part-f-what-was-proven-and-what-wasnt) | What was really drawn, and what was only simulated | Read before promising anything |
| [Appendix](#appendix-the-code) | The code itself | Every drawing |

Files beside this one, all optional: `scripts/` (the same code as in the appendix), `examples/eyes/` (reference, planners, the two exact plans, stage pictures, the original driver), `examples/tiger-unpainted/` (a tiger's face planned without any reference by an agent that had only this skill; simulated, never drawn in Paint) and `examples/colour-eyes-unpainted/` (a full-colour version, also only simulated). Pictures (`.jpg`, `.png`, the reference too) may be missing from a copy of this skill, as they are from Vormir's. Nothing needs them: every picture named here is also described in words, the exact plans hold every stroke, and running the planners in the two `-unpainted` folders makes their previews again.

## What you need

- Windows 11 with the new Paint, and Python with `numpy`, `opencv-python` and `scipy`. It ran on `py -3.12` (numpy 2.3.4, scipy 1.17.1, OpenCV 5.0.0). Check with `py -3.12 -c "import numpy,cv2,scipy"`. On that PC, Python 3.10 and 3.11 were there too, but without OpenCV, so try each version you find.
- A way to run commands, to look at picture files, and to see the screen:

| You are in | See the screen | Bring Paint forward | Draw |
| --- | --- | --- | --- |
| **Claude**, with computer use | `screenshot`, `zoom` | `request_access(["Paint"])`, then `request_full_control` | `paint.py draw` from the shell |
| **Vormir**, with Desktop on | `desktop_screenshot`, with `region` for a close-up | `desktop_window` | the `desktop_paint` tool, which runs `picture.py` and `paint.py`; never the shell |

- The user's go-ahead to take over the mouse. While it draws, they can't use the computer for anything else. Say how many minutes it will take, that **Esc** stops it, and that clicking another window pauses it. A direct request to draw in Paint is that go-ahead: tell them, don't ask again.

## The workflow for any picture

`scripts/picture.py` does the planning, so the result does not depend on how well you can draw. Your part is to choose the picture and its important places, to look hard at the preview, and to run the steps in order. Each step is given for Claude's shell first; the Vormir call that does the same is in [the table below](#the-same-steps-in-vormir).

### 1. The picture

You need an image file.

- **The user gave one**: use that file, unchanged. Don't redraw, "improve" or describe it into something else.
- **The user only described something** ("draw a tiger"): use a picture if you can get one properly: ask the user for it, or make one with an image tool if you have one and they are happy with that. Otherwise make it yourself by [the workflow by hand](#the-workflow-by-hand), which needs no reference.
- **These same eyes again**: [Part D](#part-d-this-exact-artwork) has the exact plan.

Look at the picture and write down, in the picture's own pixels:
1. **The boxes that matter most**: each face, and each pair of eyes inside it; an animal's eyes; lettering; a logo. They become `--focus`. The picture you see may have been scaled for you, so get its real size first:
   ```bash
   py -3.12 -c "import cv2,sys; print(cv2.imread(sys.argv[1]).shape[1::-1])" IMAGE
   ```
2. **Whether to crop.** The finest brush is 1 px with a hard edge, so a face less than about 150 px wide in Paint can't look finished. If the user wants the person and not the whole scene, crop to them with `--crop`.
3. **Whether it is a pencil drawing on paper**, photographed or scanned. Then use `--paper`, which makes the paper white and spends no time on its stains.

### 2. A fresh Paint window

A Paint window that is already open may hold the user's unsaved work. Leave it alone and open another:

```powershell
Start-Process mspaint
```

```bash
py -3.12 $K/scripts/paint.py windows              # the newest start time is yours; note its number H
py -3.12 $K/scripts/paint.py layout --hwnd H      # finds brush, colours, canvas, zoom
```

Maximise it, with the ribbon open and zoom at 100 %. `layout` tells you if something is missing. In Claude, then ask for the screen (`request_full_control`), because dragging the mouse doesn't work in computer-use's background mode, and take one `screenshot` to check that Paint is in front and the canvas is empty.

### 3. Plan, and look

```bash
py -3.12 $K/scripts/picture.py plan IMAGE WORKDIR --hwnd H --minutes 5 --focus 560,60,760,330 --focus 600,130,740,170
```

It takes 5 to 20 seconds and writes into WORKDIR:

| File | What it is |
| --- | --- |
| `target.png` | The picture at drawing size, as big as the canvas in view allows |
| `plan.json` | The strokes, for `paint.py draw` |
| `preview.png` | What Paint will show |
| `compare.jpg` | The target with your focus boxes in pink, the preview, and where they differ (bright is wrong) |

**Open `compare.jpg` and judge it** before anything touches Paint:

| You see | Do |
| --- | --- |
| A pink box beside the face instead of on it | You measured on a scaled picture. Work the box out again and plan again |
| Bright spots on an eye, a mouth, lettering | Add a small `--focus` box there |
| Broad flat patches where there was soft shading | More minutes |
| The subject is small and rough | `--crop` closer |
| Grey dirt where paper should be | `--paper` |
| Good everywhere that matters | Draw it |

**How many minutes?** Use 5 unless the user says otherwise. Means over seven very different pictures (three photos of people, a pencil drawing, a glowing stone, a black hole, a cartoon logo), computed, not drawn:

| Minutes | Colour off by (2 can just be seen) | Structure the same | Use it for |
| --- | --- | --- | --- |
| 1 | 7.6 | 75 % | A quick sketch. Flat pictures and logos are already right |
| 2 | 2.8 | 85 % | |
| 3 | 2.1 | 88 % | Someone in a hurry |
| **5** | **1.7** | **90 %** | Nearly everything |
| 8 | 1.6 | 91 % | Hair, fur, pencil shading |
| 12 | 1.5 | 92 % | The last bit; more than this is hardly worth watching |

A logo reached 0.5, photos of people 1.5 to 1.7, the black hole 2.2, the stone 2.2, the pencil drawing 2.5. Promise "a close, painted copy", not a photograph.

### 4. Draw

Say how many minutes it will take, that Esc stops it, and that the mouse is taken meanwhile. Then:

```bash
py -3.12 $K/scripts/paint.py check WORKDIR/plan.json --hwnd H       # it fits, and how long it takes
py -3.12 $K/scripts/paint.py marks --hwnd H                         # only the first time on a computer
py -3.12 -u $K/scripts/paint.py draw WORKDIR/plan.json --hwnd H     # in the background, or with a long timeout
```

After `marks`, take a screenshot. You should see eight rows of ticks: widths 1, 2, 4, 8, 16, then red, teal and gold. If a row is missing or every row is black, stop and read [Part E](#part-e-what-failed-and-what-fixed-it). Clear the canvas with **Ctrl+A, Delete** (this leaves the selection tool active; `paint.py` picks the brush up again by itself).

The order on screen is: one quick middle-coloured ground, coats with a 16, 8, 4 and 2 px brush, thin lines along hair and edges, and a last coat at 1 px. Early on it looks like a blurred poster. That is right: likeness comes in the second half.

If it stops, it prints the group to carry on from: the same command with `--from N`. Drawing a group twice does no harm, the brush is opaque.

### 5. Compare the canvas with the picture, and repair

```bash
py -3.12 $K/scripts/picture.py fix WORKDIR --hwnd H --minutes 1.5 --focus 560,60,760,330
```

`fix` reads the real canvas from Paint's window, without the mouse. It says how close the drawing really came ("The drawing in Paint now: ..."), and plans strokes only for what is still wrong: a group that was skipped, a colour that didn't arrive, a gap, and then more detail. Look at `compare.jpg` again: its second picture is now the canvas **after** the repair.

- If "now" is close to what the plan promised (within about 1), the drawing worked. The repair is extra polish: draw it if the user still wants to watch, or for a face.
- If "now" is much worse, something went wrong in Paint. Take a screenshot, find out what in [Part E](#part-e-what-failed-and-what-fixed-it), then draw the repair.

```bash
py -3.12 -u $K/scripts/paint.py draw WORKDIR/fix.json --hwnd H
```

Tested on canvases damaged on purpose (one group in ten missing, one in fifteen in bright green), about 75 seconds of repair brought the colour error from 3.9 to 1.7, 3.2 to 2.4 and 5.4 to 2.7, against 1.5, 2.2 and 2.5 for the undamaged plans.

Take a screenshot, look at the whole and then close up at the focus. Once more `fix` is allowed; a third time gains nothing.

Want something the planner can't know, such as livelier eyes or longer lashes? Add it by hand on top, with [the workflow by hand](#the-workflow-by-hand), step 5, starting from `Sketch(W, H, under="WORKDIR/fix.png")`, and Part C.

### 6. Hand it back

In Claude, call `release_full_control`. Tell the user what was drawn, how close it came, that it is unsaved, and what isn't perfect. Don't save, close or touch any other window unless they ask.

### The same steps in Vormir

Every command above is a `desktop_paint` call there. It is the same program, started by Vormir, so the Stop button, the panic key and a moved mouse all stop it. **Never run `draw` or `marks` from a shell in Vormir: nothing could stop it.**

| Step | Call |
| --- | --- |
| Find your new window | `{"action": "windows"}`, then use the newest as `hwnd` |
| Plan | `{"action": "plan", "image": full path, "hwnd": H, "minutes": 5, "focus": [[560,60,760,330]]}`, with `"crop": [..]` or `"paper": true` if needed |
| Draw | `{"action": "draw", "plan": the plan.json that DONE named, "hwnd": H}` |
| How far is it | `{"action": "status"}` |
| Compare and repair | `{"action": "fix", "hwnd": H, "minutes": 1.5, "focus": [[...]]}`, then `draw` with the fix.json it named |
| Stop | `{"action": "stop"}` |

- A picture the user attached is in your working directory under `attachments/`. `image` wants the **full** path: your working directory plus that.
- `plan`, `fix`, `draw` and `marks` go on in the background. Call `status` again and again until it says DONE or STOPPED, and only then go on. A finished `plan` or `fix` also shows you `compare.jpg`, so look at it there.
- `plan` and `fix` don't use the mouse and don't need a shell, numpy or write access of your own.
- `layout`, `check` (with `plan`) and `marks` exist too. `draw` also takes `from`, `to` and `at`.
- If it stopped because the user moved the mouse or pressed Stop, tell them, and carry on with `from` only when they ask.
- Clear the canvas with `desktop_key`: ctrl+a, then delete. For a close-up, take a `desktop_screenshot`, then another with `region` [x0, y0, x1, y1] in its pixels.
- Open a fresh Paint with your normal way of opening apps, and maximise it with `desktop_window`.

---

## The workflow by hand

This is how the eyes were made: you decide every curve, tone and hair, and `strokes.py` is your set of pencils. Use it when there is no picture to copy, when the user wants your own composition, or to add hand-made detail on top of an automatic drawing.

### By hand 1. Open a fresh Paint window

A Paint window that is already open may hold the user's unsaved work. Leave it alone and open another:

```powershell
Start-Process mspaint
```

```bash
py -3.12 $K/scripts/paint.py windows              # the newest start time is yours; note its number
py -3.12 $K/scripts/paint.py layout --hwnd H      # finds brush, colours, canvas, zoom
```

Maximise it, with the ribbon open and zoom at 100 %. `layout` tells you if something is missing.

In Claude, then ask for the screen (`request_full_control`): dragging the mouse doesn't work in computer-use's background mode. Take one `screenshot` to check that Paint is in front and the canvas is empty.

In Vormir, every `paint.py` command below is a `desktop_paint` call instead (see [the same steps in Vormir](#the-same-steps-in-vormir)). It is the same program, started by Vormir, so the Stop button, the panic key and a moved mouse all stop it. Never run `draw` or `marks` from a shell there: nothing could stop it. `windows` also says which Python to plan with. A long drawing goes on in the background: call `desktop_paint` with `status` again and again until it says DONE or STOPPED, and only then look or go on. If it stopped because the user moved the mouse or pressed Stop, tell them, and carry on with `from` only when they ask. Clear the canvas with `desktop_key`: ctrl+a, then delete. Keep your plans in your own working folder and give full paths. For a close-up, take a `desktop_screenshot`, then another with `region` [x0, y0, x1, y1] in its pixels.

### By hand 2. Decide the picture

**With a reference** (the stronger route): crop to the subject, enlarge it to the drawing size, and get a copy with a grid to read coordinates from.

```bash
py -3.12 $K/scripts/strokes.py grid REF.png WORKDIR --crop x0,y0,x1,y1 --width 1280
```

Look at `grid.png` and write down, in its pixels: the outline of every region that needs its own treatment (each lock of hair, each brow, each eye), centres and radii of round things, and 7 to 9 points along every important curve. This reading by eye is where likeness comes from. Take your time over it.

**Without a reference**: make the picture yourself as arrays first, and plan strokes only once it looks right.
1. List the few measurements everything hangs on: middle line, eye centres and radius, edges of nose and mouth, outline of the head.
2. If the subject is symmetric, work in half-face coordinates (distance out from the middle, y) and mirror them: `s.mirror(points, side)`. Then nudge each side a little, because perfect symmetry looks printed.
3. Build a tone array in this order: base tone, form shading (soft blobs, light from one side), markings (`ribbon` for stripes), then the features.
4. For hair or fur, keep a separate direction field: `growth` makes one from a few arrows.
5. Save the array as a picture, look, correct, repeat. Then go on to step 3 with it as `t`.

`examples/tiger-unpainted/target.py` does exactly this, and is the one to copy. `examples/colour-eyes-unpainted/target.py` is the same idea in colour.

**Size.** On a 1920x1080 screen at 125 % scaling, the canvas in view is 1287 x 771 pixels. The eyes were 1280 x 701. Rows hidden by the taskbar can't be drawn. So: picture width + X at most 1287, height + Y at most 771.

### By hand 3. Plan the strokes and look at them

```python
import sys; sys.path.insert(0, r"K/scripts")
from strokes import *

ref  = cv2.imread("ref.png"); t = tones(ref); H, W = t.shape
s    = Sketch(W, H)
hair = region(W, H, [(88,24),(290,24),...])                 # polygons read off grid.png
eyes = oval(W, H, (392,352,168,72))
shade(s, t)                                                 # 1. soft tone, pale to dark
ridges(s, t, skip=hair | eyes)                              # 2. the outlines
strands(s, t, hair)                                         # 3. hair along its grain
U, L = curve([(238,338),...,(528,386)]), curve([...])       # 4. the hand-made focal part
iris(s, 412, 351, 47, U, L)
s.lay("lid", 3, [(along(U, 242, 527) + (0, k), .07) for k in (0, 2)], 1)
lashes(s, U, 244, 505, outward=-1)
s.save("plan.json", "preview.png")
```

Open `preview.png` and judge it as a drawing, then look at the focal point enlarged: `s.closeup("eyes.png", x0, y0, x1, y1)`. Change the plan until you'd be proud of the preview: that costs seconds here and minutes in Paint.

Anything the library lacks, write yourself: a stroke is only a list of points, and `s.lay(name, width, [(points, grey or "rrggbb"), ...])` is all it takes. Greys are laid from pale to dark; for pale hairs on top of dark ones, pass `dark_last=False`.

**Keep it cheap to draw.** Time is `1.14 s per colour + 0.61 s per width change + 0.0116 s per stroke + 0.00145 s per point`. Points are nearly free, separate strokes and colours are not, so:
- fill areas with long zigzags, not dabs;
- chain neighbouring hairs into one there-and-back stroke;
- group strokes by colour, and share a few greys (5 to 13) instead of one for each stroke.

This took the same picture from 68,731 strokes to 5,401, and it looked better.

**Budget**: 5 to 10 minutes of drawing is good to watch. The eyes took 6. A fur-covered tiger needed 25,000 strokes, about 10 minutes, because short hairs can't be chained without showing. Beyond that, ask the user first. `paint.py check` lists the time for each layer, so you can see what to thin out. Striped or furry tone makes `shade` expensive: blur the tone map first, or use 9 levels instead of 13.

### By hand 4. Check, calibrate, draw

```bash
py -3.12 $K/scripts/paint.py check plan.json --hwnd H               # does it fit, how long, which layers cost most
py -3.12 $K/scripts/paint.py marks --hwnd H                         # ticks in 5 widths, greys and colours
```

The picture is centred by its own width and height, so a second plan of the same picture lands in the same place. `--at X,Y` puts its corner somewhere else; then give the same `--at` for every plan of that picture. The two eyes plans are bare lists from before this existed, so they need their `--at 3,34`.

After `marks`, take a screenshot. You should see eight rows of ticks: widths 1, 2, 4, 8, 16, then red, teal and gold. If a row is missing or every row is black, stop and read [Part E](#part-e-what-failed-and-what-fixed-it). Clear the canvas with **Ctrl+A, Delete** (this leaves the selection tool active; `paint.py` picks the brush up again by itself).

Draw the soft tone first, look, then the rest:

```bash
py -3.12 -u $K/scripts/paint.py draw plan.json --hwnd H --to 6      # groups 0-5
py -3.12 -u $K/scripts/paint.py draw plan.json --hwnd H --from 6
```

Run long ones in the background or with a long timeout. If one stops, it prints the group to carry on from. Drawing a group twice does no harm: the brush is opaque.

### By hand 5. Look, then finish

Take a screenshot, and `zoom` into the focal point and into the second most important area. List what is weaker than you want. On the eyes it was: lashes too even, irises flat, gaps in the finger outlines, visible steps in the shading.

Fix by **drawing over**, never by erasing. Start the second plan on the first one's preview, so you still see the true result:

```python
s = Sketch(W, H, under="preview.png")
hatch(s, t, inside=255 - (hair | eyes))       # melts the tone steps
s.lay("finger outlines", 2, [(spline([...]), .24)], 1)
s.save("finish.json", "finish.png")
```

Look at `finish.png`, take out whatever makes it worse, and draw it. Look once more. One finishing pass was enough.

`picture.py fix` works here too, if you saved your tone or colour array as a picture: put it in a folder as `target.png`, with a `target.json` holding `{"scale": 1, "corner": [0, 0]}`.

### By hand 6. Hand it back

In Claude, call `release_full_control`. Tell the user what was drawn, that it is unsaved, and what isn't perfect. Don't save, close or touch any other window unless they ask.

---

# Part A. Universal MS Paint techniques

In short:

- **One tool does everything**: the round brush at 100 % opacity. Width and colour do the rest. Pencil, fill, shapes, eraser, text, layers and opacity were not used, so there is nothing to learn about them here.
- **Layers are only the order you draw in.** Opaque paint covers what is under it, so draw from soft to crisp, pale to dark, back to front, with white highlights last.
- **Zoom stays at 100 %**, so one picture pixel is one screen pixel.
- **Width** is set through Windows UI Automation on the slider called "Size", in exact pixels. **Colour** is typed as hex into Edit colours.
- **The seconds are known before you draw**, so the planner can spend them where they show most (A7, A11).
- **Wait for proof, not for time.** Paint lags behind the mouse. Before typing a colour, the script waits until the dialog's blue OK button is really on screen. After it, with a brush of 4 px or more, it reads the canvas back to see that the colour arrived.

Measured on Windows 11, the new Paint, 1920x1080 at 125 % scaling, window maximised, ribbon open. `paint.py layout` finds these again on another machine; the fixed numbers are here so you can check it, or do it by hand.

## A1. The tools used

| Tool | Used for | Why |
| --- | --- | --- |
| **Brush** (the plain round one, first in the Brushes list) | Every stroke: shading, lines, hair, highlights | Hard, opaque, predictable, and it matches OpenCV's anti-aliased line of the same width |
| **Size** slider, 0 to 90 | Widths 9, 8, 7, 6, 5, 4, 3, 2, 1 | Takes exact pixels |
| **Edit colours** (the colour wheel) | Every colour, as hex | Exact, and the same every time |
| **Select all + Delete** (Ctrl+A, Delete) | Clearing test marks and failed starts, four times | Quicker than erasing. It leaves the selection tool active |
| **Undo** (Ctrl+Z) | Once, to take back a stray dot | Never for correcting the drawing: one press takes back one stroke out of thousands |
| **Cancel** in the colour dialog | Closing it without a change | `paint.py` does the same when it finds the dialog still open |

Seen in the brush list but not used: Calligraphy brush, Calligraphy pen, Airbrush, Oil brush, Crayon, Marker, Natural pencil, Watercolour brush. Their texture can't be previewed, so the plan would stop matching the canvas. Opacity stayed at 100, and zoom at 100 %.

Not used at all: Pencil, Fill, Text, Eraser, Colour picker, shapes, curves, Layers. The eraser was once in hand by accident, which is why the first test showed nothing. Fill in particular can't be trusted over soft, anti-aliased edges.

## A2. Coordinates

Three systems, easily mixed up:

| System | Size here | Who uses it |
| --- | --- | --- |
| Physical pixels | 1920 x 1080 | `paint.py`, UI Automation, the real mouse |
| Computer-use screenshot | 1456 x 819 | `screenshot`, `zoom`, `left_click` |
| Picture pixels | e.g. 1280 x 701 | the plan |

- physical = screenshot x 1.3187 (1920 / 1456).
- physical = canvas corner + `--at` + picture. Here the canvas corner is (316, 249), and the eyes used `--at 3,34`, so picture (0,0) was at physical (319, 283).
- The script calls `SetProcessDpiAwarenessContext(-4)` first. Without it Windows hands out scaled coordinates, and everything lands 25 % off.
- The canvas is 1287 x 828, but the window shows it only to y = 1032, and the taskbar can cover everything below 1020. That leaves 771 rows.
- `hand-original.py` also clamps x to 1283, so a stroke never ends on the canvas's resize handle.

## A3. Where things are

Physical pixels:

| Thing | Place | How `paint.py` finds it |
| --- | --- | --- |
| Brushes button | (503, 122) | AutomationId `BrushesSplitButton`, a little above its middle: the lower half opens the list |
| "Brush is selected" | a blue edge at x 520, y 98-108 | 33/125 from the button's left edge, at its top |
| Edit colours | (1308, 136) | name "Edit colours" / "Edit colors" |
| Canvas | (316, 249), 1287 x 783 in view | AutomationId `image` |
| Size / Opacity sliders | x 20-61, y 296-604 / 679-990 | sliders named "Size", "Opacity" |
| Zoom | bottom right | AutomationId `ZoomSliderControl`, 100 = 100 % |
| Dialog: hex field | (1100, 253) | from the window's centre (960, 554): +140, -301 |
| Dialog: OK | (764, 909) | -196, +355 |
| Dialog: Cancel | (1155, 909) | +195, +355 |
| Dialog: proof it is open | (620, 909) is OK-button blue | -340, +355 |
| Parking place for the mouse | (503, 1045) | below the Brushes button, on the status bar, so no hover highlight confuses the blue-edge test |

The dialog offsets are in pixels at 125 % and are scaled for other settings. **They are worked out, not read**: opening the dialog through UI Automation froze Paint's answers for over a minute. Click it with the mouse instead.

## A4. The mouse

`SendInput` through ctypes, with absolute moves: `flags = 0x8001 | 0 / 2 / 4` (move, button down, button up), and x scaled as `(x + .5) * 65536 / 1920`. No library needed.

One stroke: move to the first point, press there, move through every point, release at the last one, with a 1 ms wait after each event. `timeBeginPeriod(1)` makes 1 ms waits real; without it each takes about 15 ms.

A click: move, 40 ms, press, 30 ms, release, 50 ms.

Before drawing, points that bend a line by less than 0.45 px are dropped (`cv2.approxPolyDP`). That took the main drawing from 143,918 points to 71,241 mouse moves with no visible change.

Paint joins the points with straight lines. A curve looks smooth when its points are close: 3 px steps along outlines, 8 points for a 35 px lash, 90 for a ring 94 px across.

## A5. Size

UI Automation, through PowerShell: find the slider named `Size`, take its `RangeValuePattern`, `SetValue(n)`, and read the value back. `paint.py` prints it as `size 4 -> 4`. Each change costs about 0.6 s, most of it starting PowerShell.

Widths 1, 2, 4, 8 and 16 were measured on a screenshot, and each was exactly that many pixels.

## A6. Colour

1. Click Edit colours.
2. Wait until the OK button's blue is on screen: `b > 200, g > 140, r < 130` at the proof point.
3. Wait 0.22 s, then click the hex field.
4. Ctrl+A, then type `#` and six digits, as characters rather than keys, so the keyboard layout doesn't matter. 4 ms between them.
5. Tab, so the field takes the value. Click OK.
6. Wait until the blue is gone, then 0.18 s more.
7. New in `paint.py`, not yet used live: after the first stroke in that colour with a brush of 4 px or more, read the canvas where the stroke began, and stop if the colour isn't there within 5 s. The dialog closing only proves that it closed.

About 1.1 s each, and about 0.13 s for the dialog to appear when Paint is idle.

## A7. Speed

Measured with Paint in front:

| What | Sent in | Paint caught up after |
| --- | --- | --- |
| 100 short lines, 1 px | 1.0 s | 0.75 s |
| 100 short lines, 8 px | 1.0 s | 0.72 s |
| 100 long hairs, 12 points each, 1 px | 3.0 s | 0.24 s |
| 1 zigzag of 1,500 points, 4 px | 2.5 s | 0.24 s |

So about 55 separate strokes a second is the limit, and a long stroke costs little more than a short one. 1 ms per point was fine, and so was 2.2 ms. Faster wasn't tried. If corners get cut on another machine, raise `--pace` to 0.002.

The formula `1.14 x colours + 0.61 x width changes + 0.0116 x strokes + 0.00145 x points` was fitted to the log of the real run and gives its 214 s back exactly. `paint.py check` uses it.

## A8. Guards

They exist because each of these went wrong once (see [Part E](#part-e-what-failed-and-what-fixed-it)):

- **Only while this window is in front.** Before each stroke, the script compares the front window with the handle. If it differs, it waits up to 5 minutes, then goes on by itself.
- **Esc stops it**, with the button released and the group number printed.
- **`ready()` before every group**: if the colour dialog is still open, cancel it; if the brush isn't selected, select it, up to three times; otherwise stop.
- **`arrived()` after each new colour**: the canvas is read back (step 7 above).
- **`fit()` before anything**: a plan that would leave the visible canvas is refused, because those strokes would land on Paint's buttons or the taskbar.
- **`--hand-back`, added afterwards for Vormir, not used in the real drawing.** It stops at once when the user moves the real mouse more than 40 px or clicks. Comparing the pointer with where it was left does not work, because the script puts it back every millisecond; it listens for mouse events without Windows' "injected" mark instead, which costs no measurable time (1.6 ms a move with and without). It also ends, letting go of the button, within about 10 ms of its stdin closing, so it can't outlive the app that started it. Only Vormir should pass it: from a shell whose stdin is closed it would end immediately.

## A9. Computer-use calls that worked

```text
ToolSearch             "computer-use"                  loads all the tools in one go
request_access         ["Paint"]                       the user approves
app_list_windows       Microsoft.Paint_8wekyb3d8bbwe!App
app_screenshot / app_zoom  (with window_id)            look at a window in the background, without taking the screen
request_full_control                                   needed for drawing
screenshot             scale 0.3 to 0.5 for a quick check
zoom                   [390,350,1060,560]              close-up, in screenshot coordinates
computer_batch         key ctrl+a, wait .5, key Delete, wait .5, screenshot      clears the canvas
release_full_control                                   when done
```

- Background mode can look and click, but can't drag, so it can't draw.
- Taking the screen hides other apps' windows until it is released.
- A key press is refused while the user is typing in Claude's window. Wait a few seconds and try again.

## A10. The calculations, written out

The code is in the appendix. This is what it computes, so you can change it knowingly.

| What | Calculation |
| --- | --- |
| Mouse position | `X = round((x + 0.5) * 65536 / screen width)`, the same for Y with the height. Sent as `SendInput` with flags `0x8001` (absolute move), plus 2 for button down or 4 for up |
| Picture to screen | `screen = canvas corner + at + picture`. At 100 % zoom there is no scale factor. Centred: `at = (view - picture size) // 2` |
| Points left out | Douglas-Peucker at 0.45 px. The line can't move by more than half a pixel |
| Preview line | The eyes: `cv2.polylines`, points x 16, shift 4, anti-aliased. Now: `brush()`, which copies Paint's own edge (A12) |
| Time | `1.14 C + 0.61 S + 0.0116 N + 0.00145 P` seconds, for C colours, S width changes, N strokes, P points after thinning |
| Paper and tone | `t = grey / paper * 1.02`, then `t = 1 - max(0, (1 - t) - 0.035) * 1.22`, kept in .05 to 1 |
| Grey of a tone step | halfway between its level and the next one: `(T[k] + T[k+1]) / 2`, the last one with .16 |
| Grey to hex | `v = round(255 * grey)`, colour `(v, v, min(255, v + 2))` |
| Gathering greys into n pencils | the 1st, 3rd, 5th... of 2n+1 evenly spaced quantiles; each stroke takes the nearest |
| Direction of hair | structure tensor: `J = blur([gx*gx, gx*gy, gy*gy])`, `angle = 0.5 * atan2(2 Jxy, Jxx - Jyy) + 90 degrees` |
| Dark lines | larger eigenvalue of the second derivatives: `(xx + yy)/2 + sqrt(((xx - yy)/2)^2 + xy^2)`. Kept where it is a peak across the line and over 7 % of the maximum; followed while over 4.5 % |
| Walking along a field | new direction = half old + half field, made length 1. Stops if the field turns by more than 53 degrees (dot product under .6) |
| Zigzag fill | rotate the mask by the pencil's angle, cut rows 0.86 brush apart, join each row to the one above if 90 % of 12 points between them are inside, rotate the points back |
| One hair | quadratic Bezier: `(1-u)^2 root + 2u(1-u) pull + u^2 tip` |
| Upper lash, main pass | `o` = 0 at the inner corner to 1 at the outer; `g` = clump number (i // 3). lean = interp(o; 0,.3,.6,1; -.35,.05,.45,1.0) + (i % 3 - 1) * .10 + .10 sin(2.2 g). length = interp(o; 0,.3,.7,1; 13,25,34,36) * (.8 + .2 sin(1.7 g)) * random(.88 to 1.05). pull = root + (side * L * (.5 sin(lean) + .16), -.16 L). tip = root + (side * L * sin(.8 lean), -L * cos(.8 lean)) |
| Long lash, finishing pass | lean = interp(o; 0,.3,.6,1; -.30,.12,.55,1.02) + .16 sin(1.9 i). length = interp(o; 0,.25,.7,1; 15,32,46,44) * random(.78 to 1.08). pull = (side * L * (.45 sin(lean) + .20), -.10 L). tip = (side * L * sin(.85 lean), -.95 L cos(.85 lean)) |
| Lower lash | length = random(7 to 15) * (.75 + .5 o). lean = -.15 + .85 o + .2 sin(2.1 i). Root 5 px under the lid line |
| Iris fibre | from the centre, at angle t: from a*r to b*r, with the outer end turned by up to .05 rad |
| Light fibre's grey | `.60 + .24 sin(t) + noise(.07)`: y points down, so sin(t) = 1 is the bottom |

## A11. How picture.py turns any picture into strokes

It is the method of the eyes drawing (soft tones as zigzags, pale to dark, then lines along the grain), made automatic, with one idea added: **every candidate stroke has a price and a worth.** The price is its seconds in Paint (A7). The worth is how much nearer it brings the canvas to the picture, summed over its pixels. The best worth per second is taken until the minutes are used up. So time goes by itself to where the eye would miss something, and a plain sky costs almost nothing.

| Step | What it does | Brush | Colours | Share of the time |
| --- | --- | --- | --- | --- |
| ground | One quick coat in the picture's middle colour under everything that isn't paper, so no white flecks show through | 16 px | 1 | 5 % |
| coat | Picture blurred a little, reduced to a few colours, each patch filled | 16 px | 12 | 10 % |
| coat | The same, sharper | 8 px | 18 | 14 % |
| coat | | 4 px | 24 | 18 % |
| coat | | 2 px | 28 | 22 % |
| lines | Thin lines from the worst places on, along the grain while the colour holds | 2 px | 14 | 8 % |
| lines | | 1 px | 18 | 12 % |
| coat | The smallest patches | 1 px | 28 | 16 % |
| again | 2 px coat, 1 px lines, 1 px coat, 1 px lines, with whatever time is left | | | |

What a step doesn't use goes to the later ones. Under 5 minutes the number of colours falls with the time (`(minutes / 5) ** 0.8`), because changing colour costs 1.14 s.

| Part | Calculation |
| --- | --- |
| Colour difference | Distance in CIE Lab (`cv2.COLOR_BGR2LAB` on floats). About 2 can just be seen, 10 is plain, 40 is another colour |
| Worth of a pixel | `d ** 1.3 / 10 ** 0.3` before, minus the same after. The power makes one big mistake count for more than many small ones. Tried 1, 1.2, 1.5 and 2 |
| Focus | Inside an ellipse a bit larger than the box, worth x 3, fading out over about 15 px |
| Palette | k-means in Lab on the pixels that still need paint, weighted by how wrong they are. If one exact colour makes up over a quarter of a cluster, that colour is used as it is, so logos get their true colours |
| A patch | Its outline first, with the brush inside the edge, then a zigzag over the middle that overlaps it by 0.6 brush |
| Direction of the zigzag | The grain of the picture averaged over the patch (doubled angles, so opposite directions don't cancel). Where there is no clear grain, the eyes drawing's pencil slant, -58 degrees |
| Edges between patches | A patch is spread a third of a brush under its darker neighbours, which are painted later, but never over a place that is already right |
| Lines | Start where the canvas is most wrong, follow the structure tensor both ways in 1.5 px steps for up to 60, stop when the colour changes by 16 in Lab or a place is taken |
| Whether a colour is used at all | Only if its strokes together are also worth the 1.14 s for changing to it |
| Order | Inside each step from pale to dark |

`fix` is the same engine started on the real canvas instead of white paper. There is no other trick in it: what is right already is worth nothing, so nothing is painted there.

To change the balance, edit `STEPS` at the top of `picture.py`. Ten other splits were tried on seven pictures (more or fewer colours, more time for 2 px or 4 px, no lines, more lines, larger or smaller smallest patches, less of the coarse coats); none was clearly better. Leaving the lines out was one of the worst.

## A12. Paint's round brush, pixel for pixel

The preview is only worth something if it shows what Paint will do. So the finished eyes were read back from Paint's own window, all 1280 x 701 pixels, and compared with the same 6,465 strokes drawn in Python in many ways:

| Simulated as | Pixels exactly right |
| --- | --- |
| Soft (anti-aliased) lines, which the eyes were planned with | 71 % |
| Hard lines, points on whole pixels | 82 % |
| **`brush()` in `strokes.py`** | **94 %** |

What `brush()` does, and so what Paint does at 100 % opacity and 125 % scaling:
- points land on whole pixels;
- widths 1 to 5 have a **hard edge** and come out half a pixel wider than their number;
- from 6 px on, the edge is blended;
- lines of odd width sit half a pixel up and to the left.

So at full strength thin lines are steppy, not smooth. Nothing can be drawn finer than one hard pixel, and the planner knows that. Widths 1 to 9 were in that drawing; 16 follows the same rule but was only seen in the test marks.

---

# Part B. Reusable artistic principles

In short:

- **Tone carries likeness, line carries crispness.** Blurred, nested tones first; thin sharp lines over them.
- **Spend the detail where people look.** The eyes have hand-placed curves and their own code; the cheeks are 13 greys.
- **Follow the form.** Hair runs along its grain, iris fibres run out from the pupil, lashes fan from the lid.
- **Vary inside a rule.** Each hair gets its own length, angle and grey, drawn from a narrow range. No variation looks printed, too much looks messy.
- **Taper by overlap**: the root drawn again at 2 px, the whole hair at 1 px.
- **Nothing pure black but the pupil and lashes, nothing pure white but the catchlights.** Those extremes make eyes look wet.

Values marked † belong to the eyes drawing (1280 px wide). Scale them with the size of your picture; the rest carries over.

## B1. From intention to strokes

Break the subject into kinds of mark, not into objects. Each kind has its own way of being drawn:

| Kind | In the eyes | Function |
| --- | --- | --- |
| Soft form | skin, shadows, the roundness of fingers | `shade`, or `flats` in colour |
| Contour | fingers, ears, the ledge | `ridges` from the reference, `spline` by hand |
| Directional texture | hair, brows; a coat of fur | `strands`, `tufts`; `growth` + `fur` |
| Focal construction | iris, lids, lashes | `curve` + `iris` + `lashes`, placed by hand |
| Surface | pencil grain on the skin | `hatch` |
| Sparkle | catchlights, wet lower lid, shine in hair | `lay` with white or near-white, last |

Proportion and perspective come from measuring the reference: the grid gives true positions, so nothing is guessed. Without a reference, decide the few numbers that matter first. For the colour eyes these were the middle line of the face, the eye's corners, the iris centre and radius, and one lid curve mirrored for both sides.

Depth comes from three things: tone (hollows beside the nose darker, the cheeks left as paper), overlap (fingers over the ledge, hair over brow and ear), and sharpness (crisp at the eyes, soft elsewhere).

Composition was the reference's own. The crop kept the strongest part, two eyes between two horizontal lines, and let it fill the canvas.

## B2. Tone

`tones(image)` turns a photo of a drawing into clean darkness values:

1. Find the paper's own brightness: close the image at quarter size with a 61 px square, blur by 30.
2. Divide by it and multiply by 1.02. Uneven light is gone, and the paper is pure white.
3. Forgive the first 3.5 % of grey (grain, dust), then strengthen the rest by 1.22.
4. Smooth with a bilateral filter (9, 0.10, 4): noise goes, edges stay.

For an ordinary photo, with no paper in it, skip the division: use plain grey, 0 to 1.

`shade` then lays **13 nested tones**:

| Darker than | .972 | .945 | .915 | .88 | .84 | .80 | .75 | .69 | .62 | .54 | .45 | .35 | .25 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Brush† | 9 | 9 | 8 | 7 | 6 | 6 | 5 | 5 | 4 | 4 | 3 | 3 | 3 |
| HEX | f4f4f6 | ededef | e5e5e7 | dbdbdd | d1d1d3 | c6c6c8 | b8b8ba | a7a7a9 | 949496 | 7e7e80 | 666668 | 4c4c4e | 343436 |
| RGB | 244, 244, 246 | 237, 237, 239 | 229, 229, 231 | 219, 219, 221 | 209, 209, 211 | 198, 198, 200 | 184, 184, 186 | 167, 167, 169 | 148, 148, 150 | 126, 126, 128 | 102, 102, 104 | 76, 76, 78 | 52, 52, 54 |

- **Nested**: each tone fills everything *at least* that dark, so a darker tone always sits on a slightly lighter one. No gaps can show, and the edges read as soft shading.
- **Close together in the light end.** Skin lives between .84 and 1, so half of the steps are there. Even steps would band the skin and waste tones in the dark.
- **Wide brush for pale, narrow for dark**: pale areas are big and soft, dark ones small and exact.
- Blur the tone map by 2.2† first, so that shapes are smooth. Remove specks under 260, 110 and 60 px†.
- The mask is shrunk by the brush width before filling, so paint stays inside its shape. After the fill, the edge is traced once, which cleans up the zigzag's ends.
- The zigzag runs at -58 degrees, and every other tone at -49, so they never line up into a pattern. Rows are 0.86 of the brush apart: they overlap just enough.

## B3. Line

`ridges` finds the dark lines in the tone map (the larger eigenvalue of its second derivatives, thinned to its crest) and walks along each in 3 px steps, strongest first. Each step keeps half of the old direction, so the line flows. A 5-point average smooths it further. A traced line marks its surroundings as used, so it is never traced twice.

Each line is drawn **twice**: 2 px at 0.62 of the local tone, then 1 px at 0.5 of it with a 0.35 px shake. That gives a dark core in a softer edge, like graphite.

Lines made by hand are splines:
- `curve` when y follows from x (lids, brows, horizons): natural cubic through 7 to 9 points.
- `spline` for shapes that turn back on themselves (fingers, nails, petals): cubic along the length of the line, 40 points.
- `bezier` for single hairs: root, a pull point, tip. 5 to 12 points.

Read more points where the curve turns, fewer where it is straight. If a preview curve bulges between points, add one there.

## B4. Colour

**The pencil drawing** used only greys with 2 added to blue, such as `#949496`. That makes them graphite rather than printer's grey. Every one is in [Part D](#part-d-this-exact-artwork), as hex and RGB.

How a stroke got its grey: **take the tone under it, and go darker by a random share.**

| Marks | Grey = local tone x | Limits |
| --- | --- | --- |
| Outline, wide / thin | .62 / .5 | at least .12 / .10 |
| Hair | .45 to .95, minus .04 | .08 to .8 |
| Brow hairs | .35 to .85 | .06 to .6 |
| Hatching | minus .02, .035 or .05 | .3 to .98 |
| Iris, rim fibres / inner | fixed .26 / .40, +-.09 | .1 to .72 |
| Iris light fibres | .60, +.24 at the bottom, -.24 at the top | .4 to .95 |

This is why everything belongs together: marks take their value from where they are.

Then the greys are gathered into a few pencils (`pencils=`): 9 for hair, 6 for brows, 7 for hatching. They are chosen so that each covers an equal share of the strokes, and laid from pale to dark unless you pass `dark_last=False`. The eye can't tell, and it saves a minute of colour changes.

| Role | Colour |
| --- | --- |
| Paper, strongest light, catchlight | `ffffff` (255, 255, 255) |
| Shine in hair, wet lower lid | `ededef` (237, 237, 239) |
| Deepest accents | pupil `0a0a0c` (10, 10, 12), long lashes `0f0f11` (15, 15, 17), lid line and lashes `121214` (18, 18, 20), rim `1f1f21` (31, 31, 33) |
| Ledge lines | `333335` (51, 51, 53) |
| Finger outlines in the finishing pass | `3d3d3f` (61, 61, 63) |
| Lower lashes | `333335` (51, 51, 53), clearly softer than the upper ones |

**The full-colour eyes** (simulated, not painted) used these. They worked well together in the picture:

| Part | Hex, base first |
| --- | --- |
| Skin | base `d9a184` (217, 161, 132); light `efc3a4` (239, 195, 164) `f7d5b8` (247, 213, 184) `f9dcc2` (249, 220, 194) `fbe6d2` (251, 230, 210); warm `e8b796` (232, 183, 150) `e58f7c` (229, 143, 124); shadow `a7664f` (167, 102, 79) `8d5142` (141, 81, 66) `8a4c3d` (138, 76, 61) |
| Eyeshadow | crease `6d3440` (109, 52, 64), outer `4b1f30` (75, 31, 48) `5a2433` (90, 36, 51), line `3c1622` (60, 22, 34); lid `a85c4a` (168, 92, 74) -> `e6a878` (230, 168, 120) -> `ffe3b8` (255, 227, 184), sparkle `fff0cf` (255, 240, 207) |
| White of the eye | `e2d6d3` (226, 214, 211), edges `8f747a` (143, 116, 122), light `f6efeb` (246, 239, 235), pink corners `d99a94` (217, 154, 148) `c9706a` (201, 112, 106) |
| Iris | `2f7f78` (47, 127, 120), light `6fc4ae` (111, 196, 174) `c8f2dc` (200, 242, 220), dark `0d3c47` (13, 60, 71), rim `06222c` (6, 34, 44), round the pupil `d79a3c` (215, 154, 60) `7c4316` (124, 67, 22); pupil `070508` (7, 5, 8) |
| Brows | `1d100f` (29, 16, 15) `2b1815` (43, 24, 21) `3b211b` (59, 33, 27) `512f26` (81, 47, 38) `7d5240` (125, 82, 64), mostly the middle three |
| Lashes and liner | `0a0609` (10, 6, 9) `150b10` (21, 11, 16) `120a10` (18, 10, 16); lower lashes `2a171a` (42, 23, 26) |

What to take from it for other palettes:
- **Shadows change hue as well as getting darker.** Skin shadow goes towards red-brown, not grey; the eyeshadow towards plum.
- **The white of an eye is never white**: a pinkish grey, darker at the sides and under the lid. Only the reflection is white.
- **One colour against its opposite**: teal iris, amber ring, copper lid.
- **No pure black**: the darks carry a little red or plum.

For a colour reference, `flats(sketch, image)` picks the colours itself, by k-means in Lab, where equal distance looks like equal difference. It lays four coats, 14, 6, 3 and 2 px, each only where the canvas is still visibly off. The full colour picture came to 82 colours, 18,662 strokes, about 7 minutes. Then draw hair, lashes and lights on top by hand with their hex colours: a fill can't make a fine line look alive.

## B5. Order

| | What | Why there |
| --- | --- | --- |
| 1 | Tones, pale to dark | Everything sits on them, and they show early whether the placement is right |
| 2 | Outlines, 2 px then 1 px | Need the tone behind them |
| 3 | Hair, pale to dark, then shine | Covers outlines it passes over |
| 4 | Brows | Over the skin tone |
| 5 | One eye at a time: iris fibres, rim, pupil, catchlight, lid lines, lower lid, lashes, lower lashes | Each covers the rough ends of the one before: the rim hides the fibre ends, the lid line hides the lash roots |
| 6 | The ledge | Long clean lines, last, over every stray end |
| 7 | Finishing pass: hatching, finger outlines, then in each eye light fibres, lid shadow, catchlights, long lashes | Only now can you see what is missing |

**What each stage needs before it, and why it can't move:**

| Stage | Must come after | Must come before | Otherwise |
| --- | --- | --- | --- |
| A darker tone | every paler tone | all lines | pale paint covers the darker one |
| Outlines | all tones | hair | tone buries the line |
| Hair, dark | outlines | hair shine | the shine disappears |
| Iris fibres | tones | rim, pupil | their ragged ends show |
| Rim and pupil | fibres | catchlight, lids | |
| Catchlight | pupil | - | the pupil covers it. The finishing pass adds a lid shadow, so it draws the light again |
| Lid lines | iris | lashes | the iris would run over the lid |
| Lashes | lid lines | - | the roots show as dots on the lid |
| Ledge | tones, hair, fingers' tone | - | hair ends stick out over it |
| Finishing pass | everything, plus a look | - | you would be guessing |

**Protecting finished work.** Paint has no masks here, so the plan does it: hair, brows and eyes are masks that the outline tracer and the hatching must stay out of, with a 4 px margin for the hatching. Fibres that would cross a lid curve are dropped before drawing. Anything that must be sharp comes after anything soft near it.

**Inside one group**, strokes share a width and colour, so their order doesn't show. Between groups, pale comes before dark.

## B6. Natural, not mechanical

- **Random inside a narrow range**, from a fixed seed. Angles +-0.10 rad, lengths +-10 to 30 %, grey as in the table above. With a seed, the preview and the canvas are the same drawing, and you can correct it.
- **Clumps**: lashes lean together in threes, with a slow wave (`sin(g * 1.7)`) in their length. Even spacing looks like a comb.
- **Change along the form**: lashes go from 13 px leaning in, at the inner corner, to 36 px leaning out. Brow hairs turn from upright to lying flat.
- **Curves for everything organic.** The only straight lines are the ledge and the hatching, and even the ledge drops 2 px across the page.
- **Taper**: the first 5 of 8 points at 2 px, then all 8 at 1 px.
- **Lines with breaks** look drawn. Perfectly closed outlines look like clip art. But join them where the viewer looks, as with the fingers.
- **Hatching at one slant** (-1.02 rad), as one hand holding one pencil does.

## B7. Looking and correcting

When to look, and at what (the real count of looks is in [Part E](#part-e-what-failed-and-what-fixed-it)):

| When | Look at | Asking |
| --- | --- | --- |
| Every time the plan changes | the preview, whole | Is it the person, the pose, the light? Anything odd at thumbnail size? |
| Before drawing | the preview, focal point enlarged | Would I be happy if this were the result? |
| After the tones are on the canvas | screenshot | Position, scale and colours as in the preview? |
| After the main pass | screenshot + zoom on the focal point + zoom on the next area | What is the weakest thing here? |
| After the finishing pass | the same | Is anything worse than before? |

Order of judging: silhouette and placement, then light and dark masses, then the focal point, then edges, then texture. An error early in that list makes the later ones pointless.

Correct by painting over: a dark line joins a gap, hatching hides a step, white restores a light. Because the second plan starts from the first preview, you see the corrected whole before touching the canvas. If the canvas itself is wrong (misplaced, wrong tool), clear it and draw again. Drawing 6 groups again takes 70 seconds; rescuing a bad start takes longer.

**Done** means: nothing pulls the eye away from the focal point, the focal point holds up when enlarged, and the next thing you'd fix is something only you would notice. Then stop. Every further pass risks making it fussy.

## B8. What made it good

In order of effect:

1. **True placement**, read from a grid on the reference.
2. **Soft tone under crisp line.** Either alone looks like a filter or a colouring book.
3. **The eyes built by hand**, in the right order, with a lid shadow over the iris and one clean white light.
4. **Full range**: untouched paper to near-black.
5. **Hair along its real direction**, with light strands on top.
6. **Variation** in every repeated mark.
7. **One finishing pass**, aimed at what the close-up showed.

---

# Part C. Subject-specific techniques

Sizes are for the eyes drawing: eyes 290 px wide, iris radius 45 to 47. Scale lengths by your eye's width / 290. Angles are radians with y pointing down.

## C1. Eyes

Everything hangs on three things per eye: the centre and radius of the iris, the upper lid curve, and the lower lid curve. Read them with care.

The order, with what `iris()` and `lashes()` do for you:

1. **Iris fibres**, 1 px, 230 of them. Half run from 0.62-0.74 of the radius to the rim, dark (.26). Half from 0.40-0.50 to 0.62-0.86, mid (.40). Darker at the top, lighter at the bottom. Any that would cross a lid is dropped.
2. **Rim**, 2 px, grey .12, two rings 1.4 px apart, only between the lids.
3. **Pupil**, about a third of the iris, rings at 2, 5, 8, 11, 14 px drawn with a 4 px brush, grey .04.
4. **Light fibres**, 120, grey .60 +-.24, brightest at the bottom, where light gathers opposite the catchlight. None beside the catchlight.
5. **Lid shadow**: five 2 px lines that follow the upper lid, 5 to 13 px below it, inside the iris. Without it the eye stares.
6. **Catchlight**: one white mark, 6 px brush, on the pupil's upper edge, and a small one (3 px) low on the other side. The same side in both eyes.
7. **Lids**: upper line 3 px twice, 2 px apart, grey .07; thinner lines 3 px above and 4 px below it. Lower lid 1 px, grey .35, and a pale (.93) 2 px line 7 px under it, where it is wet.
8. **Upper lashes**, then lower.

Expression is in the upper lid. Covering the top of the iris looks calm; white showing above it looks frightened.

## C2. Lashes

- Upper, first layer: 74 per eye, lengths from the inner corner out 13, 25, 34, 36 px, leaning -0.35, 0.05, 0.45, 1.0. In threes.
- Second layer, the finishing pass: 44 longer ones, 15, 32, 46, 44 px, leaning -0.30, 0.12, 0.55, 1.02. This is what gave them sweep.
- Shape: they leave the lid sideways and curl up. The pull point is out to the side and low.
- Lower: 46, 7 to 15 px, 1 px wide, grey .2, starting 5 px under the lid line. Shorter, paler, further apart.

## C3. Brows

`tufts()` with a polygon mask and an angle for each place. 1,150 hairs, 13 to 25 px.

- Angles across the brow on the left of the picture, for x 205, 250, 330, 450, 560: 2.2, 2.75, 3.05, 3.45, 4.05. On the right, for x 718, 800, 900, 1000: -.95, -.50, -.28, -.12. So hairs stand up near the nose and lie flat towards the temple.
- Skip places lighter than .80 in the reference, so the brow keeps its soft edge.
- Every ninth hair again at 2 px.

## C4. Hair

`strands()` with a polygon for each lock.

- Lines follow the reference's grain, 5 px steps, 8 to 25 steps each way, stopping at the mask's edge.
- Four in five are 1 px, the rest 2 px. Greys vary widely: that is what separates the strands.
- Last, about 70 nearly white lines (.93). They are the shine, and they cost two seconds.
- Where the reference has no grain (a flat area), pass your own direction field as `flow`: (cos, sin) arrays.

## C5. Fur and animals

From the tiger in `examples/tiger-unpainted/` (simulated, not yet drawn in Paint). Open its `preview.jpg` first. Fur is not hair: short, one-way, from a root.

- **Direction first.** `growth(w, h, [(x, y, dx, dy), ...])`. On a tiger, about 40 arrows on half the face: up the nose and forehead, out over the cheeks, down the chin.
- **A coat in layers**, each with `fur(...)` and its own grey, as a share of the tone under it: 2 px undercoat (.70 to .92), 1 px dark hairs (.48 to .86), stripe hairs at 2 px (.07 to .17), then pale hairs on top (1.12 to 1.45, with `dark_last=False`), and a few pale ones across the stripes' edges.
- **Length changes with place**: 12 px on the nose, 30 or more in the ruff.
- **Stripes** are `ribbon` masks, thin at both ends, filled with stripe hairs so the edge is furry, not cut.
- **Black rims** (eyes, lips): fill them, then let short hairs grow out across the edge.
- **Eyes**: `iris` with a smaller `pupil` (.28), and a wide black rim with a tear line running down beside the nose.
- **Nose**: soft tone, hundreds of tiny arcs for the pebbled skin, black nostrils.
- **Whiskers last**, in the finishing pass: white and 2 px at the root where they cross the face, with a thin dark line 2 px below as a shadow, then grey and 1 px where they leave it for bare paper. Start them in rows of dots.
- **Chain only where hairs are dark or dense.** On pale fur the hops between chained hairs show as little boxes.

What was still weak, so start by improving it: the eyes looked a little human, the mouth too straight, the cheek stripes merged, and the whole leaned towards ink rather than soft pencil.

## C6. Hands and fingers

- Roundness is tone: pale down the middle, darker at the edges and where fingers meet. `shade` does it from the reference.
- Outlines: `ridges` first, then long splines over them in the finishing pass, 2 px, grey .24. One spline per visible edge, running from joint to tip.
- Each nail is one open curve, not a closed oval.
- A dark, soft shadow under the hand sets it on the ledge.

## C7. Skin

- Leave the lightest parts as paper. Skin isn't grey all over.
- Darkest beside the nose and under the brow, then under the eye.
- Hatch the mid-tones (.50 to .955) only.

## C8. Something nobody has drawn yet

**If there is a picture of it, use [the workflow for any picture](#the-workflow-for-any-picture)**: it needs no recipe for the subject, and people, a stone, a black hole, a pencil drawing and a logo all came out close with the same settings. What follows is for drawing it by hand. Apart from the animal, none of it was tried; it is how the same method would carry over.

1. Get a reference if you can, or ask the user for one. Crop it, enlarge it, put the grid on.
2. Name the focal point. It gets hand-placed curves and its own code; everything else comes from the functions.
3. Sort the rest by kind of mark (the table in [Part B](#part-b-reusable-artistic-principles), B1).
4. Use the closest recipe:

| Subject | Start from |
| --- | --- |
| Portrait | eyes as above; mouth: the line between the lips is the darkest, the lips are mostly tone; nose: tone only, outlines just at the nostrils |
| Animal | "Fur and animals" above, and the tiger's `plan.py`; give the pupil its own shape (a cat's is a slit) |
| Flower, leaf | `shade` or `flats` for the petals, `spline` edges, veins as `bezier` from the base outward |
| Landscape | `flats`, back to front, distant things paler and softer; `tufts` for grass, small ones far away |
| Building, car | straight edges as two-point strokes, `curve` for the rest; `shade` for reflections; no shake in the lines |
| Still life, metal, glass | `shade` with more levels in the darks, crisp `spline` highlights last |
| Cartoon, logo | `flats` with few colours and no finer coats, then bold `spline` lines, 4 to 6 px |

5. **Fit the canvas.** Scale the picture to the canvas in view. Scale line widths with it, but never below 1 px, so leave out detail that would need half a pixel. For a small canvas, use fewer tones (7 or 8) and fewer hairs.
6. **Change of palette**: keep the tones, change the colours. Squint at the preview in grey: if it doesn't work there, no colour will save it.
7. Look at the preview as hard as before. The functions give a start; the likeness comes from your corrections.

---

# Part D. This exact artwork

Everything in this part belongs to this one picture. Coordinates are picture pixels (1280 x 701); add (319, 283) for the physical screen position used that day.

Two commands, from an empty canvas, in a maximised window at 100 % zoom:

```bash
py -3.12 -u $K/scripts/paint.py draw $K/examples/eyes/1_drawing.json.gz --hwnd H --at 3,34    # 88 groups, 5,401 strokes, about 285 s
py -3.12 -u $K/scripts/paint.py draw $K/examples/eyes/2_finish.json.gz  --hwnd H --at 3,34    # 30 groups, 1,064 strokes, about 58 s
```

**Without the two plan files**, with only this file: the planners in the appendix make them again, stroke for stroke, but they need the same reference picture. Ask the user for it (515 x 388), crop and enlarge it as in D3, then do D1. Without the reference too, the coordinates and colours below give the same composition, not the same strokes.

## D1. Redraw it

1. `Start-Process mspaint`, maximise, ribbon open, zoom 100 %, canvas at its usual 1287 x 828.
2. `paint.py windows`, take the newest handle, `paint.py layout`, then `paint.py marks`. Look, then Ctrl+A, Delete.
3. `paint.py draw examples/eyes/1_drawing.json.gz --hwnd H --at 3,34 --to 6`. About 73 s. The canvas should look like `stage-shading.jpg`.
4. The same with `--from 6`. About 214 s. Compare with `stage-first-pass.jpg`.
5. `paint.py draw examples/eyes/2_finish.json.gz --hwnd H --at 3,34`. About 55 s. Compare with `result.jpg` and `result-eye.jpg`.

To make the plans again instead: put `ref.png` in an empty folder and run `1_drawing.py FOLDER`, then `2_finish.py FOLDER`. They write `pplan2.json` and `touch.json`, checked to be identical to the two files above, and the previews `psim2.png` and `touch.png`. The seed is 5, with numpy 2.3.4, scipy 1.17.1 and OpenCV 5.0.0.

## D2. How it came about

| Time | Step |
| --- | --- |
| 0:00 | Asked for "beautiful women eyes" in Paint. Computer-use loaded, Paint access granted, sliders found |
| 2 min | Full-colour eyes built in numpy at 2x, then improved: calmer lids, larger irises, finer lashes and brows |
| 4 min | Turned into 64,317 brush strokes and simulated. Never drawn: the user sent a pencil reference and asked for that instead |
| 5 min | New Paint window opened, because the open one held the user's sketch. Reference enlarged, grid added, coordinates read |
| 6-8 min | First pencil plan: 68,731 strokes, then 20,460 |
| 8-14 min | Test ticks (eraser was selected), then three failed starts on the shading: see [Part E](#part-e-what-failed-and-what-fixed-it) |
| 14 min | Timed short strokes against long ones, and rewrote the plan as long zigzags and chained hairs: 5,401 strokes |
| 15 min | Canvas cleared. Groups 0-5: 1,653 strokes, 73 s. Looked: good |
| 17 min | Groups 6-87: 3,748 strokes, 214 s. Looked, then zoomed on the eyes and the hand |
| 20 min | Finishing pass planned on the preview; pale scratches and a doubled finger line taken out |
| 21-22 min | Finishing pass drawn: 1,064 strokes, 55 s. Looked, zoomed, screen given back |

## D3. The reference

A pencil drawing sent by the user, 515 x 388. Cropped to rows 92-296 and columns 72-444 (`a[92:296, 72:444]`, so 372 x 204) and enlarged to 1280 x 701 with Lanczos. `grid.jpg` is the same with a line every 80 px.

## D4. Regions and curves

All read off the grid by eye.

**Hair**, four polygons:
- left lock: (88,24) (290,24) (262,70) (215,170) (196,260) (192,400) (214,535) (196,535) (165,430) (130,300) (112,235) (98,150)
- fringe: (400,24) (548,24) (500,100) (420,170) (350,215) (300,300) (205,345) (240,318) (320,250) (200,245) (200,232) (330,185) (390,120)
- right, inner: (930,24) (1030,24) (1048,140) (1042,330) (1012,460) (972,550) (1000,470) (1018,340) (1005,200) (970,90)
- right, outer: (1040,24) (1226,24) (1218,160) (1200,290) (1185,340) (1192,400) (1140,545) (1122,555) (1130,420) (1150,310) (1120,150) (1060,60)

**Brows**:
- left: (205,290) (215,255) (260,228) (330,222) (400,228) (480,248) (566,262) (566,312) (500,302) (420,282) (340,246) (250,246)
- right: (718,302) (716,262) (800,236) (900,208) (1000,198) (1004,220) (920,240) (830,272) (760,300)
- right, the end beyond the hair: (1050,212) (1072,222) (1100,278) (1086,262)

**Areas kept free for the eyes**: ovals at (392,352), 168 x 72, and (898,348), 160 x 68 (half-widths and half-heights).

| | Left of the picture | Right |
| --- | --- | --- |
| Iris centre, radius | (412,351), 47 | (891,350), 45 |
| Upper lid | (238,338) (262,352) (290,343) (330,322) (375,308) (420,308) (460,322) (495,348) (528,386) | (768,384) (790,358) (820,332) (860,312) (900,307) (945,316) (985,334) (1018,345) |
| Lower lid | (285,350) (310,374) (350,391) (400,399) (450,396) (490,390) (528,388) | (768,386) (800,391) (850,396) (900,395) (945,384) (980,364) (1005,346) |
| Pupil centre | (415,349) | (894,348) |
| Upper lid line, x from-to | 242-527 | 769-1015 |
| Lashes, x from-to | 244-505, long ones 242-505 | 790-1014 |
| Lower lid line / lower lashes | 290-526 / 300-496 | 770-1002 / 812-992 |

**Finger outlines** in the finishing pass, six splines, 2 px, grey .24:
1. (108,590) (140,556) (172,540) (200,536) (240,541) (290,560) (322,574) (340,588) (336,606)
2. (240,528) (262,512) (290,505) (318,511) (345,517) (368,505) (395,498) (440,510) (492,532)
3. (492,532) (540,518) (585,513) (630,520) (690,536) (735,556) (752,572) (742,580)
4. (492,532) (525,550) (552,578) (566,598)
5. (336,606) (325,622) (332,616) (370,622) (410,646) (450,672) (486,679) (520,672) (536,666) (560,674) (590,679) (618,670) (631,655) (612,622) (590,600) (566,594)
6. a nail: (470,604) (482,604) (508,630) (528,658) (520,666)

**Ledge**: (0,21) (640,22) (1279,23) at 3 px; (0,602) (100,601) and (738,596) (1279,597) at 2 px.

## D5. The main drawing

1. **Groups 0-12, tone.** 13 greys, `f4f4f6` to `343436`, 9 px to 3 px. 3,875 strokes, over half of the total. After group 5 the whole picture can already be recognised.
2. **Groups 13-23, outlines.** Ears, fingers, nails, ledge: 2 px, then 1 px darker.
3. **Groups 24-38, hair.** 1 px in nine greys, 2 px in five, then 27 pale strands of shine.
4. **Groups 39-47, brows.** Chained hairs, five to a stroke, then every ninth at 2 px.
5. **Groups 48-66, the left eye**, then **67-85, the right one**: fibres, rim, pupil, light, lids, lashes, lower lashes.
6. **Groups 86-87, the ledge**: three long lines over every loose end.

What the first pass left to fix, seen in the close-ups: lashes short and even, flat irises, gaps in the fingers' outlines, steps in the shading.

## D6. The finishing pass

1. **Groups 0-6**: 671 hatch lines on the skin, 9 to 20 px, all at -1.02 rad, from `eaeaec` to `b0b0b2`.
2. **Group 7**: the six finger splines.
3. **Groups 8-18, the left eye**, then **19-29, the right one**: light fibres, five lines of lid shadow (`3b3b3d`, `2f2f31`), a 6 px and a 3 px white catchlight, 44 long lashes (roots 2 px, then whole at 1 px, `0f0f11`).

The earlier catchlight (4 px) is covered by the new one.

## D7. Every group

"First stroke starts" lets you check position: it is where the mouse goes first in that group.

#### 1_drawing: 88 groups, 5,401 strokes

| Group | Layer | Width | HEX | RGB | Strokes | Covers x, y | First stroke starts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | shade 0 | 9 | `f4f4f6` | 244, 244, 246 | 129 | 0-1280, 15-700 | (95,88) (115,57) (114,72) |
| 1 | shade 1 | 9 | `ededef` | 237, 237, 239 | 150 | 0-1280, 16-694 | (160,58) (160,58) |
| 2 | shade 2 | 8 | `e5e5e7` | 229, 229, 231 | 247 | 0-1280, 17-690 | (130,70) (130,70) |
| 3 | shade 3 | 7 | `dbdbdd` | 219, 219, 221 | 290 | 0-1280, 17-688 | (0,25) (7,17) (15,17) |
| 4 | shade 4 | 6 | `d1d1d3` | 209, 209, 211 | 394 | 0-1280, 17-687 | (0,21) (3,17) (8,19) |
| 5 | shade 5 | 6 | `c6c6c8` | 198, 198, 200 | 443 | 0-1280, 18-686 | (0,25) (6,18) (13,18) |
| 6 | shade 6 | 5 | `b8b8ba` | 184, 184, 186 | 464 | 0-1280, 17-684 | (96,66) (98,62) (100,67) |
| 7 | shade 7 | 5 | `a7a7a9` | 167, 167, 169 | 450 | 0-1280, 18-684 | (98,68) (99,66) |
| 8 | shade 8 | 4 | `949496` | 148, 148, 150 | 393 | 0-1280, 18-683 | (2,22) (4,18) (7,20) |
| 9 | shade 9 | 4 | `7e7e80` | 126, 126, 128 | 397 | 0-1280, 19-682 | (1,21) (3,19) (7,20) |
| 10 | shade 10 | 3 | `666668` | 102, 102, 104 | 335 | 0-1265, 18-680 | (1,20) (2,19) |
| 11 | shade 11 | 3 | `4c4c4e` | 76, 76, 78 | 147 | 24-1137, 19-390 | (25,20) (25,20) |
| 12 | shade 12 | 3 | `343436` | 52, 52, 54 | 36 | 294-936, 314-362 | (295,348) (295,348) |
| 13 | outlines | 2 | `808082` | 128, 128, 130 | 10 | 145-1173, 31-606 | (1142,345) (1141,349) (1140,355) |
| 14 | outlines | 2 | `737375` | 115, 115, 117 | 10 | 102-1139, 158-604 | (713,548) (717,550) (722,552) |
| 15 | outlines | 2 | `6a6a6c` | 106, 106, 108 | 17 | 100-1217, 113-589 | (361,508) (357,510) (352,513) |
| 16 | outlines | 2 | `606062` | 96, 96, 98 | 12 | 87-1217, 234-664 | (596,512) (592,512) (586,512) |
| 17 | outlines | 2 | `555557` | 85, 85, 87 | 13 | 84-1231, 186-680 | (300,505) (295,505) (289,506) |
| 18 | outlines | 2 | `414143` | 65, 65, 67 | 11 | 4-1276, 219-679 | (709,604) (713,602) (719,600) |
| 19 | outlines | 1 | `666668` | 102, 102, 104 | 12 | 102-1173, 30-606 | (1142,345) (1142,349) (1140,355) |
| 20 | outlines | 1 | `58585a` | 88, 88, 90 | 19 | 100-1217, 113-604 | (713,549) (718,550) (723,552) |
| 21 | outlines | 1 | `525254` | 82, 82, 84 | 13 | 87-1217, 304-649 | (87,339) (88,343) (89,349) |
| 22 | outlines | 1 | `464648` | 70, 70, 72 | 16 | 84-1231, 186-680 | (300,504) (296,505) (289,506) |
| 23 | outlines | 1 | `3a3a3c` | 58, 58, 60 | 13 | 4-1276, 213-679 | (709,604) (713,602) (719,600) |
| 24 | hair | 1 | `ababad` | 171, 171, 173 | 55 | 104-1215, 24-496 | (1142,353) (1142,363) (1140,373) |
| 25 | hair | 1 | `929294` | 146, 146, 148 | 69 | 95-1224, 24-532 | (1205,164) (1204,174) (1202,184) |
| 26 | hair | 1 | `818183` | 129, 129, 131 | 57 | 105-1224, 28-530 | (130,194) (130,204) (131,214) |
| 27 | hair | 1 | `757577` | 117, 117, 119 | 70 | 125-1198, 29-534 | (1045,32) (1055,32) (1065,33) |
| 28 | hair | 1 | `69696b` | 105, 105, 107 | 69 | 89-1214, 24-534 | (961,33) (971,34) (981,36) |
| 29 | hair | 1 | `606062` | 96, 96, 98 | 57 | 89-1225, 27-536 | (1022,265) (1023,275) (1023,285) |
| 30 | hair | 1 | `565658` | 86, 86, 88 | 70 | 112-1225, 24-530 | (282,34) (272,34) (262,34) |
| 31 | hair | 1 | `48484a` | 72, 72, 74 | 63 | 95-1223, 26-530 | (120,168) (120,178) (121,188) |
| 32 | hair | 1 | `333335` | 51, 51, 53 | 58 | 92-1209, 24-506 | (416,166) (408,172) (400,177) |
| 33 | hair | 2 | `c1c1c3` | 193, 193, 195 | 20 | 108-1209, 31-483 | (942,40) (952,42) (958,50) |
| 34 | hair | 2 | `99999b` | 153, 153, 155 | 23 | 123-1203, 26-498 | (1070,34) (1079,35) (1089,37) |
| 35 | hair | 2 | `838385` | 131, 131, 133 | 22 | 89-1226, 27-526 | (181,42) (176,50) (173,60) |
| 36 | hair | 2 | `707072` | 112, 112, 114 | 24 | 112-1224, 25-471 | (232,27) (222,28) (212,27) |
| 37 | hair | 2 | `606062` | 96, 96, 98 | 21 | 107-1220, 49-532 | (371,194) (363,200) (356,207) |
| 38 | hair light | 1 | `ededef` | 237, 237, 239 | 27 | 105-1188, 27-540 | (1076,27) (1086,27) (1096,28) |
| 39 | brows | 1 | `6d6d6f` | 109, 109, 111 | 41 | 222-1008, 199-308 | (232,244) (229,247) (226,249) |
| 40 | brows | 1 | `58585a` | 88, 88, 90 | 55 | 221-1060, 202-316 | (235,241) (231,245) (228,249) |
| 41 | brows | 1 | `4c4c4e` | 76, 76, 78 | 43 | 305-1089, 203-314 | (332,222) (328,223) (324,225) |
| 42 | brows | 1 | `444446` | 68, 68, 70 | 45 | 210-1007, 200-305 | (232,248) (229,250) (226,253) |
| 43 | brows | 1 | `3b3b3d` | 59, 59, 61 | 54 | 199-1080, 201-313 | (217,256) (215,260) (213,264) |
| 44 | brows | 1 | `313133` | 49, 49, 51 | 50 | 214-987, 207-311 | (224,260) (222,262) (219,265) |
| 45 | brows | 2 | `626264` | 98, 98, 100 | 35 | 222-1001, 200-308 | (232,244) (229,247) (226,249) |
| 46 | brows | 2 | `454547` | 69, 69, 71 | 49 | 209-1087, 203-307 | (217,256) (215,260) (213,264) |
| 47 | brows | 2 | `2e2e30` | 46, 46, 48 | 36 | 227-1008, 212-297 | (239,248) (236,249) (233,251) |
| 48 | iris | 1 | `8e8e90` | 142, 142, 144 | 10 | 374-448, 337-390 | (389,348) (385,348) (381,347) |
| 49 | iris | 1 | `7c7c7e` | 124, 124, 126 | 5 | 379-445, 322-388 | (395,339) (390,335) (385,332) |
| 50 | iris | 1 | `5e5e60` | 94, 94, 96 | 8 | 374-448, 318-397 | (392,343) (387,341) (382,340) |
| 51 | iris | 1 | `525254` | 82, 82, 84 | 8 | 372-450, 309-398 | (412,332) (412,326) (412,320) |
| 52 | iris | 1 | `454547` | 69, 69, 71 | 7 | 365-458, 325-382 | (390,344) (388,343) (385,342) |
| 53 | iris | 1 | `3d3d3f` | 61, 61, 63 | 7 | 387-458, 314-394 | (404,333) (402,329) (401,326) |
| 54 | iris | 1 | `303032` | 48, 48, 50 | 7 | 370-455, 309-398 | (387,335) (382,332) (378,328) |
| 55 | iris rim | 2 | `1f1f21` | 31, 31, 33 | 4 | 365-459, 308-398 | (459,351) (459,354) (458,358) |
| 56 | pupil | 4 | `0a0a0c` | 10, 10, 12 | 5 | 401-429, 335-363 | (417,349) (417,350) (417,350) |
| 57 | the light | 4 | `ffffff` | 255, 255, 255 | 3 | 413-423, 330-336 | (413,330) (423,330) |
| 58 | the light | 2 | `dbdbdd` | 219, 219, 221 | 1 | 397-410, 371-377 | (397,371) (403,375) (410,377) |
| 59 | lids | 3 | `121214` | 18, 18, 20 | 2 | 242-527, 306-387 | (242,341) (253,349) (265,352) |
| 60 | lids | 2 | `252527` | 37, 37, 39 | 1 | 258-509, 310-367 | (258,355) (268,356) (278,353) |
| 61 | lids | 2 | `1d1d1f` | 29, 29, 31 | 1 | 254-517, 303-370 | (254,346) (264,349) (275,347) |
| 62 | lids | 1 | `59595b` | 89, 89, 91 | 2 | 290-526, 355-400 | (290,355) (299,365) (309,373) |
| 63 | lids | 2 | `ededef` | 237, 237, 239 | 1 | 308-508, 379-406 | (308,379) (316,385) (324,390) |
| 64 | lashes | 2 | `121214` | 18, 18, 20 | 7 | 231-506, 296-358 | (244,343) (240,341) (236,339) |
| 65 | lashes | 1 | `121214` | 18, 18, 20 | 7 | 226-507, 280-358 | (244,343) (240,341) (236,339) |
| 66 | lower lashes | 1 | `333335` | 51, 51, 53 | 46 | 293-497, 370-418 | (300,370) (299,373) (297,376) |
| 67 | iris | 1 | `a0a0a2` | 160, 160, 162 | 7 | 854-901, 353-387 | (897,370) (899,374) (900,377) |
| 68 | iris | 1 | `737375` | 115, 115, 117 | 7 | 862-926, 323-382 | (876,340) (872,336) (867,332) |
| 69 | iris | 1 | `636365` | 99, 99, 101 | 8 | 854-934, 315-394 | (912,348) (916,347) (919,346) |
| 70 | iris | 1 | `4f4f51` | 79, 79, 81 | 8 | 852-924, 318-392 | (870,347) (864,347) (859,346) |
| 71 | iris | 1 | `474749` | 71, 71, 73 | 7 | 847-936, 312-372 | (872,343) (866,341) (861,339) |
| 72 | iris | 1 | `333335` | 51, 51, 53 | 7 | 846-936, 315-394 | (880,332) (879,330) (878,327) |
| 73 | iris | 1 | `242426` | 36, 36, 38 | 8 | 846-936, 315-385 | (896,332) (898,326) (899,321) |
| 74 | iris rim | 2 | `1f1f21` | 31, 31, 33 | 4 | 846-936, 308-395 | (936,350) (936,353) (936,356) |
| 75 | pupil | 4 | `0a0a0c` | 10, 10, 12 | 5 | 880-908, 334-362 | (896,348) (896,348) (896,349) |
| 76 | the light | 4 | `ffffff` | 255, 255, 255 | 3 | 889-899, 329-335 | (889,329) (899,329) |
| 77 | the light | 2 | `dbdbdd` | 219, 219, 221 | 1 | 876-889, 370-376 | (876,370) (882,374) (889,376) |
| 78 | lids | 3 | `121214` | 18, 18, 20 | 2 | 769-1015, 307-385 | (769,383) (779,371) (789,359) |
| 79 | lids | 2 | `252527` | 37, 37, 39 | 1 | 785-997, 311-368 | (785,368) (794,358) (802,350) |
| 80 | lids | 2 | `1d1d1f` | 29, 29, 31 | 1 | 781-1005, 304-365 | (781,365) (790,355) (799,346) |
| 81 | lids | 1 | `59595b` | 89, 89, 91 | 2 | 770-1002, 348-398 | (770,386) (779,388) (789,389) |
| 82 | lids | 2 | `ededef` | 237, 237, 239 | 1 | 788-984, 368-404 | (788,396) (796,397) (804,398) |
| 83 | lashes | 2 | `121214` | 18, 18, 20 | 7 | 789-1030, 295-357 | (791,357) (790,357) (790,356) |
| 84 | lashes | 1 | `121214` | 18, 18, 20 | 7 | 787-1036, 278-357 | (791,357) (790,357) (790,356) |
| 85 | lower lashes | 1 | `333335` | 51, 51, 53 | 46 | 812-998, 361-414 | (813,398) (813,400) (813,402) |
| 86 | ledge | 3 | `333335` | 51, 51, 53 | 1 | 0-1279, 21-23 | (0,21) (640,22) (1279,23) |
| 87 | ledge | 2 | `333335` | 51, 51, 53 | 2 | 0-1279, 596-602 | (0,602) (100,601) |

#### 2_finish: 30 groups, 1,064 strokes

| Group | Layer | Width | HEX | RGB | Strokes | Covers x, y | First stroke starts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | hatching | 1 | `eaeaec` | 234, 234, 236 | 89 | 75-1230, 44-681 | (577,556) (574,562) (572,568) |
| 1 | hatching | 1 | `e4e4e6` | 228, 228, 230 | 102 | 58-1275, 42-693 | (420,562) (417,567) (415,572) |
| 2 | hatching | 1 | `dfdfe1` | 223, 223, 225 | 96 | 3-1263, 38-674 | (505,554) (501,561) (496,569) |
| 3 | hatching | 1 | `d8d8da` | 216, 216, 218 | 106 | 96-1207, 40-697 | (1086,293) (1082,299) (1079,306) |
| 4 | hatching | 1 | `cfcfd1` | 207, 207, 209 | 89 | 14-1271, 38-664 | (1031,563) (1028,568) (1025,573) |
| 5 | hatching | 1 | `c3c3c5` | 195, 195, 197 | 109 | 19-1233, 40-680 | (586,470) (582,475) (579,480) |
| 6 | hatching | 1 | `b0b0b2` | 176, 176, 178 | 80 | 85-1232, 270-672 | (716,351) (712,358) (708,366) |
| 7 | finger outlines | 2 | `3d3d3f` | 61, 61, 63 | 6 | 108-752, 498-679 | (108,590) (112,584) (116,578) |
| 8 | iris light | 1 | `dadadc` | 218, 218, 220 | 19 | 384-434, 367-391 | (397,368) (393,373) (388,378) |
| 9 | iris light | 1 | `c6c6c8` | 198, 198, 200 | 25 | 378-447, 358-390 | (424,373) (427,378) (430,383) |
| 10 | iris light | 1 | `a8a8aa` | 168, 168, 170 | 17 | 372-447, 341-374 | (386,357) (381,358) (376,359) |
| 11 | iris light | 1 | `878789` | 135, 135, 137 | 21 | 377-452, 320-362 | (430,339) (433,337) (437,335) |
| 12 | iris light | 1 | `666668` | 102, 102, 104 | 18 | 378-446, 319-339 | (428,337) (433,333) (438,329) |
| 13 | lid shadow | 2 | `3b3b3d` | 59, 59, 61 | 3 | 380-452, 315-331 | (386,316) (388,315) (391,315) |
| 14 | lid shadow | 2 | `2f2f31` | 47, 47, 49 | 2 | 388-447, 311-323 | (391,311) (394,311) (397,311) |
| 15 | catchlight | 6 | `ffffff` | 255, 255, 255 | 1 | 413-421, 333-335 | (413,333) (421,335) |
| 16 | catchlight | 3 | `ffffff` | 255, 255, 255 | 1 | 399-401, 368-369 | (399,368) (401,369) |
| 17 | long lashes | 2 | `0f0f11` | 15, 15, 17 | 44 | 219-505, 292-357 | (242,340) (237,339) (233,338) |
| 18 | long lashes | 1 | `0f0f11` | 15, 15, 17 | 44 | 207-508, 268-357 | (242,340) (237,339) (233,338) |
| 19 | iris light | 1 | `d3d3d5` | 211, 211, 213 | 17 | 861-921, 358-388 | (902,374) (904,381) (907,387) |
| 20 | iris light | 1 | `bebec0` | 190, 190, 192 | 23 | 856-930, 354-387 | (896,369) (897,375) (898,380) |
| 21 | iris light | 1 | `a9a9ab` | 169, 169, 171 | 19 | 858-930, 332-385 | (917,344) (924,343) (930,341) |
| 22 | iris light | 1 | `89898b` | 137, 137, 139 | 19 | 857-931, 324-367 | (905,330) (907,327) (909,324) |
| 23 | iris light | 1 | `6f6f71` | 111, 111, 113 | 19 | 859-924, 320-356 | (906,329) (908,326) (910,323) |
| 24 | lid shadow | 2 | `3b3b3d` | 59, 59, 61 | 3 | 855-924, 316-327 | (860,321) (863,320) (866,319) |
| 25 | lid shadow | 2 | `2f2f31` | 47, 47, 49 | 2 | 863-916, 312-318 | (866,315) (868,315) (871,314) |
| 26 | catchlight | 6 | `ffffff` | 255, 255, 255 | 1 | 889-897, 332-334 | (889,332) (897,334) |
| 27 | catchlight | 3 | `ffffff` | 255, 255, 255 | 1 | 878-880, 367-368 | (878,367) (880,368) |
| 28 | long lashes | 2 | `0f0f11` | 15, 15, 17 | 44 | 790-1038, 293-357 | (790,357) (791,356) (791,356) |
| 29 | long lashes | 1 | `0f0f11` | 15, 15, 17 | 44 | 787-1050, 268-357 | (790,357) (791,356) (791,356) |

---

# Part E. What failed, and what fixed it

All of this happened while making the eyes, or while testing this skill. Where a cause was only inferred, it says so.

## E1. In the picture

| Problem | Seen in | Fix |
| --- | --- | --- |
| The gaze looked startled, the lashes like stubble | The first colour picture | Upper lid lowered over the iris, larger irises, longer uneven lashes in clumps, finer brow hairs |
| 68,731 strokes: over 20 minutes of drawing at best, for no gain | The first pencil plan, short strokes of 16, 8, 4 and 2 px | Fewer fine strokes (20,460), then a new approach: 13 nested tones filled with long zigzags (5,401). It looked better too |
| A stray dark blotch under the right of the ledge | Preview | That corner of the tone map set to paper: `tone[612:, 760:] = 1` |
| Little broken dashes along the top edge | Preview | Outlines shorter than 9 points, or wholly above y = 60, dropped |
| Steps between the greys | Close-up of the canvas | 850 thin hatch lines, each only slightly darker than its place |
| Pale hatch lines looked like scratches | Preview of the finishing pass | Only darker ones kept |
| A finger outline drawn twice, side by side | Preview of the finishing pass | One of the two removed |
| Gaps in the finger outlines | Close-up | Six long splines drawn over them |
| Irises flat, lashes too even | Close-up | Light fibres, a lid shadow, bigger catchlights, 44 long swept lashes per eye |

Left as they were: a few soft tone steps, and a few broken outlines by the hair and ears. They read as pencil.

## E2. In Paint

**The test scribble didn't show.** Paint had its eraser selected. Why wasn't proven. Fix: the script picks up the brush itself and checks for the blue edge round the button.

**The first shading went wrong after one group, twice.** The colour dialog was clicked while Paint was still catching up on strokes, so it wasn't there yet, and the hex digits went to the canvas as keyboard shortcuts ("e" is the eraser; inferred from what was on the canvas). Fix: wait for the dialog's blue OK button before typing, and for it to go afterwards. Never a fixed pause.

**Then it drew selection boxes instead of paint.** A stopped run had left the dialog open, or another tool selected. Fix: `ready()` before every group.

**"The colour box did not open" after 20 seconds**, following 333 wide strokes. The cause isn't certain. Timing afterwards showed Paint catching up in under a second, and the user was switching windows just then. It never came back with the long-stroke plan. If you see it, take a screenshot, close whatever is open, and carry on with `--from`.

**Stray dots on the canvas** came from clicks meant for a dialog that wasn't open. Cleared with Ctrl+A, Delete.

**A key press was refused** because the user was typing in Claude's window. Waiting and retrying worked.

**The user couldn't see the drawing** at first, because planning happens out of sight. Say so when you start: planning takes a few minutes, then everything appears live.

**A resumed or stopped run** is safe: groups are drawn whole, and the brush is opaque, so starting the same group again covers it.

## E3. In the library, while writing this skill

**Thin teal rings on skin** in the first colour fill. Filling "this shade and everything darker" works for greys, but in colour it spreads teal under every darker skin tone. `flats()` fills each colour's own patches instead, spread a few pixels under the darker neighbours.

**The preview was too kind.** It drew soft, smooth lines, while Paint's thin lines have hard, steppy edges. Nobody noticed until the finished canvas was read back and compared pixel by pixel: only 71 % were exactly right. With `brush()` it is 94 % (A12). The automatic plans look a little rougher in the new preview, and that is the truth.

**While building `picture.py`**, each seen by looking at the preview next to the picture:

| Seen | Cause | Fix |
| --- | --- | --- |
| White flecks between patches | Paper showing through small gaps | A ground coat first; patches spread under their darker neighbours |
| A pale halo round hair and shoulders | A wide brush painting the blurred picture over its edge | A patch's worth is measured against the sharp picture, and it never spreads over what is already right |
| A one-minute drawing was mostly white | Changing colours ate all the time | Fewer colours when there are fewer minutes |
| Flat logo colours slightly off | k-means averages a flat colour with its edge pixels | A colour that makes up a quarter of a cluster is taken exactly |
| Crash on a plain black picture | One last wrong pixel, which k-means read as three numbers | The pixel is given twice |

## E4. When a fresh agent used the skill on a tiger

It had only these files. What it ran into, all fixed since:

- **The finishing pass would have landed 17 px off.** Each plan was centred on its own strokes. Plans now carry the picture's size, and the picture is centred, not the strokes.
- **`--at 3,34` was copied into every example**, but only suits a 701-row picture.
- **`strands` can't make fur**: it walks both ways and drops anything under about 25 px. `growth`, `fur` and `ribbon` were added.
- **A flat grey ring round a small pupil**: the fibres started at a fixed distance. They now start at the pupil's edge.
- **No sign of a colour that didn't take** until the whole group was drawn. The canvas is now read back.
- **`shade` gave 7,290 strokes on striped tone.** Blurring the tone away from the eyes, and 9 levels, made it 4,071.

## E5. The abandoned plans, in full

Four plans were made before the one that was drawn. None is worth repeating, but each taught something.

| Plan | How it worked | Strokes | Why it was dropped |
| --- | --- | --- | --- |
| Colour eyes | Six coats of brush: 44, 20, 10, 5, 3, 2 px. Each coat put short strokes (up to 7-9 steps of 0.8 brush) along the lines of equal brightness, wherever the canvas was still further off than 0, 2.2, 2.4, 3.6, 5.0, 6.5 in Lab, in 14 to 28 k-means colours. Average error fell 14.7, 6.5, 3.7, 2.8, 2.5, 2.3 | 64,317 in 157 groups | The user sent a pencil reference. It would also have taken far too long: the last two coats were half of the strokes and lowered the error by only .3 and .2 |
| Pencil 1 | The same idea in grey: brushes 16, 8, 4, 2 px, started on grids of 11, 6.5, 3.6, 2.3 px, errors allowed .016, .020, .040, .075 | 68,731 in 121 groups | Looked right, but over 20 minutes to draw |
| Pencil 2 | Coarser grids (15, 9, 5.4, 4.2) and more error allowed (.022, .034, .066, .13) | 20,460 in 113 groups | Still looked right. Started three times in Paint, and went wrong each time (below) |
| Pencil 3, first version | 13 nested tones as long zigzags, hairs chained there-and-back | 5,459 in 88 groups | Became the final one after tidying: a blotch set to paper, outlines under 9 points dropped (it was 7), dashes above y = 60 dropped. 5,401 strokes |

**The lesson**: "fix wherever it is still wrong, with short strokes" is how you would program it. "Lay a tone, go darker, then draw the lines" is how a person draws. The second was 12 times cheaper and looked better.

The first colour picture also needed correcting before it was a face worth painting. What changed: upper lids lowered about 7 px at the middle (y 338 to 345), iris radius 66 to 71, the whites darkened (`e9e1df` to `e2d6d3`) with a stronger lid shadow (.74 to .82), brows from 620 hairs of 20-36 px to 900 of 15-29 px, lashes from 118 even ones to 150 in clumps of five.

## E6. The finishing pass, before and after looking

Its first preview had 1,065 strokes and two faults. Hatching used tone changes of -.055, -.03 and +.035; the paler ones read as scratches, so it became -.05, -.035, -.02. And a seventh finger spline, (350,519) (400,541) (440,563) (466,592) (490,620) (532,664), ran beside an outline that was already there, so it went. Result: 1,064 strokes. One look, two deletions, drawn.

## E7. Every look, in order

How often to look is easy to get wrong in both directions, so here is the real count: 8 looks at previews and 22 at the canvas.

| Time | Looked at | Saw | Did |
| --- | --- | --- | --- |
| 14:22 | colour picture | startled gaze, stubbly lashes | corrected lids, irises, lashes, brows |
| 14:23 | it again, then its strokes at 14:24 | "that's the face I want" | (dropped for the reference) |
| 14:25 | reference with grid | positions | wrote down the polygons and curves |
| 14:26 | pencil 1 and 2 previews | both look right | cut the strokes |
| 14:20-14:27 | Paint: controls, brush list, colour dialog | where things are | closed the dialog with Cancel |
| 14:28 | test ticks | nothing there: eraser in hand | pick up the brush first |
| 14:28 | test ticks again | all widths right | Ctrl+A, Delete |
| 14:29, 14:31, 14:32 | three starts of the shading | wrong tool, dotted boxes, a stop | cleared, fixed the driver each time |
| 14:34 | pencil 3 preview | better than before | tidied three things |
| 14:36 | canvas after 6 groups | face, hand and hair already there, in the right place | went on |
| 14:39 | canvas after all 88, then two close-ups: the eyes, the hand | even lashes, flat irises, broken finger lines, tone steps | planned the finishing pass |
| 14:40 | finishing preview | scratches, a double line | removed both |
| 14:41 | canvas, then the eyes close up | done | gave the screen back |

Of the 22 canvas looks, only 6 were at the good drawing: one after the tones, one after the main pass with two close-ups, one at the end with one close-up. With a working driver, **those six are the right number**.

## E8. Signs and what to do

| You see | Do |
| --- | --- |
| Nothing appears | Check which tool is selected; run `marks` |
| It stops with "the canvas shows #..." , or everything is black or in the last colour | The dialog didn't take the hex. Take a screenshot with it open and compare with the positions in [Part A](#part-a-universal-ms-paint-techniques) |
| `size 16 ->` with nothing after the arrow | Paint has no Size slider just then, so another tool is in hand or a dialog is open. The second failed start showed exactly this, and everything after it was wrong. Stop at once, take a screenshot |
| Each group takes twice the time `check` gave | The colour dialog isn't opening in time. Stop and look |
| Dotted rectangles | A selection tool is active. Esc, then `--from` the group it was on |
| Drawing shifted or the wrong size | Zoom isn't 100 %, or the canvas was scrolled |
| Corners cut off curves | `--pace .002` |
| It just waits | Paint isn't the front window. Click its title bar |

---

# Part F. What was proven, and what wasn't

| | |
| --- | --- |
| **Drawn in Paint** | Both plans in `examples/eyes/`, using `hand-original.py`; widths 1 to 9 in the drawing, 16 in the test marks; greys; white over dark |
| **Measured on the real canvas** | The finished eyes, read back from Paint's window: `brush()` gives 94 % of the pixels exactly. `paint.py grab` and the canvas reading in `picture.py` work on a real window |
| **Checked without drawing** | `paint.py` finds every control in a real Paint window within 1 px of where they were measured by hand, and predicts the time of the real run |
| **Computed, not yet drawn** | Everything `picture.py` plans. Seven pictures (three photos of people, a pencil drawing, a glowing stone, a black hole, a cartoon logo) at 1 to 20 minutes, plus plain white, plain black, see-through, 16-bit and tiny files. Repairing was tested on canvases damaged on purpose. It uses the same brush, colours and timing as the real drawing, but no plan of its has been drawn in Paint yet |
| **Not yet drawn with** | `paint.py draw` and `marks`. It is `hand-original.py` with control positions found instead of fixed, plus the colour check on the canvas, so run `marks` first. If that check stops a drawing whose colours look right, use `--no-verify`. If it misbehaves on a 1920x1080 screen at 125 %, `hand-original.py` is the version known to work |
| **Simulated only** | Every non-grey colour. The tiger, and `growth`, `fur`, `ribbon`, `flats` |
| **Never tried** | Other scalings and screen sizes, a second monitor, opacity below 100 % |
| **Does badly** | Fine noise and tiny busy texture (there isn't time for every speck), very small faces and lettering under about 10 px high, perfectly smooth gradients over large areas (they come out as soft steps) |

When you use one of these for the first time and it works, or doesn't, tell the user. If they agree, update this table and Part E, so the next session starts from there.

---

# Appendix: the code

Complete and working, the same as the files beside this one. Read a function before you change its use; you don't need to read it all to draw.

| File | What it is |
| --- | --- |
| `scripts/paint.py` | The hand: finds Paint's controls, sets width and colour, draws a plan |
| `scripts/picture.py` | The planner: turns any picture into strokes, and repairs the canvas afterwards |
| `scripts/strokes.py` | The pencils: tone, direction, fills, lines, hair, fur, lashes, irises, and the preview |
| `examples/eyes/1_drawing.py` | What really planned the main drawing, unchanged |
| `examples/eyes/2_finish.py` | What really planned the finishing pass, unchanged |

## scripts/paint.py

<!-- file: scripts/paint.py -->
~~~python
"""Drives one Microsoft Paint window with the real mouse: draws a stroke plan, one colour at a time.

  py -3.12 paint.py windows                              list the open Paint windows and their handles
  py -3.12 paint.py layout --hwnd H                      where this window's controls and canvas are
  py -3.12 paint.py check PLAN --hwnd H                  does the plan fit, how long will it take, layer by layer (no mouse)
  py -3.12 paint.py marks --hwnd H                       draw calibration marks (widths 1-16, greys, colours)
  py -3.12 paint.py draw PLAN --hwnd H [--at X,Y] [--from I] [--to J] [--pace .001] [--hand-back]
  py -3.12 paint.py grab PLAN OUT.png --hwnd H [--at X,Y]   save the canvas where PLAN was drawn, pixel for pixel (no mouse)

PLAN is .json or .json.gz: {"width", "height", "groups": [{"layer": name, "size": brush px, "color": "rrggbb",
"strokes": [[[x, y], ...], ...]}, ...]} in picture pixels, or just the list of groups. --at is where the picture's top
left corner goes on the canvas. Left out, the picture is centred by its width and height, so a second plan of the same
picture lands in the same place; a bare list has no size, so it needs --at.
The first time a colour is used with a brush of 4 px or more, the canvas is read back to see that the colour arrived.
It draws only while that window is in front, waits up to 5 minutes if it is not, and stops on Esc. Vormir adds
--hand-back: it also stops when the user moves or clicks the real mouse, and lets go and ends when its stdin closes, so
it can't outlive Vormir. Without it, a moved mouse only spoils a stroke.
"""
import argparse, ctypes as C, gzip, json, os, subprocess, sys, threading, time
from ctypes import wintypes as W

import cv2
import numpy as np

user32, gdi32 = C.windll.user32, C.windll.gdi32
user32.SetProcessDpiAwarenessContext(C.c_void_p(-4))      # real pixels, whatever the display scaling
C.windll.winmm.timeBeginPeriod(1)                         # lets sleep() wait about 1 ms instead of 15
user32.GetForegroundWindow.restype = W.HWND
user32.GetDC.restype = W.HDC
user32.GetDpiForWindow.argtypes = [W.HWND]
user32.GetWindowRect.argtypes = [W.HWND, C.POINTER(W.RECT)]
gdi32.GetPixel.argtypes = [W.HDC, C.c_int, C.c_int]
SCREEN = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
DC = user32.GetDC(None)
MOVED = 40                                                # px of real mouse movement within a second: the user wants it
TASKBAR = 48                                              # at 100 % scaling: it can slide over the canvas
# Seconds, fitted to the log of a real 3,748-stroke run on a 1920x1080 laptop (it predicted 214 s of 214 s).
COST = dict(colour=1.14, size=.61, stroke=.0116, point=.00145)


class Stop(RuntimeError):
    pass


# ---------------------------------------------------------------- mouse and keys
class MI(C.Structure):
    _fields_ = [("dx", W.LONG), ("dy", W.LONG), ("data", W.DWORD), ("flags", W.DWORD), ("time", W.DWORD), ("extra", C.c_size_t)]
class KI(C.Structure):
    _fields_ = [("vk", W.WORD), ("scan", W.WORD), ("flags", W.DWORD), ("time", W.DWORD), ("extra", C.c_size_t)]
class _U(C.Union):
    _fields_ = [("mi", MI), ("ki", KI)]
class INPUT(C.Structure):
    _fields_ = [("type", W.DWORD), ("u", _U)]

MOVE, DOWN, UP = 0, 2, 4
SENDING = threading.RLock()

def _send(i):
    with SENDING:
        user32.SendInput(1, C.byref(i), C.sizeof(INPUT))

def mouse(x, y, button=MOVE):
    """0x8001 = absolute move on the primary screen, whose width and height are 65536 units."""
    _send(INPUT(0, _U(mi=MI(int(round((x + .5) * 65536 / SCREEN[0])), int(round((y + .5) * 65536 / SCREEN[1])), 0, 0x8001 | button, 0, 0))))

def key(vk=0, char=0, up=0):
    """A virtual key, or a character typed as itself whatever the keyboard layout."""
    _send(INPUT(1, _U(ki=KI(vk, char, (4 if char else 0) | (2 if up else 0), 0, 0))))

def pointer():
    p = W.POINT(); user32.GetCursorPos(C.byref(p)); return p.x, p.y

def pixel(x, y):
    v = gdi32.GetPixel(DC, int(x), int(y))
    return v & 255, v >> 8 & 255, v >> 16 & 255


# ---------------------------------------------------------------- giving the mouse back (--hand-back)
class MSLL(C.Structure):
    _fields_ = [("pt", W.POINT), ("data", W.DWORD), ("flags", W.DWORD), ("time", W.DWORD), ("extra", C.c_size_t)]
HOOK = C.WINFUNCTYPE(C.c_ssize_t, C.c_int, W.WPARAM, C.POINTER(MSLL))

class Takeover:
    """Notices the user's own mouse. Comparing places can't: the script puts the pointer back every millisecond. Windows
    marks what SendInput sends as injected, so whatever comes without that mark is a real hand on a real mouse."""
    def __init__(self):
        self.taken, self.on, self.went, self.since = threading.Event(), threading.Event(), 0, 0
        threading.Thread(target=self.watch, daemon=True).start()
        if not self.on.wait(5) or not self.hook:
            raise Stop("could not watch for the user's mouse")

    def watch(self):
        user32.SetWindowsHookExW.restype = W.HHOOK
        user32.CallNextHookEx.argtypes = [W.HHOOK, C.c_int, W.WPARAM, C.POINTER(MSLL)]
        self.seen = HOOK(self.see); self.hook = user32.SetWindowsHookExW(14, self.seen, None, 0); self.on.set()
        msg = W.MSG()
        while user32.GetMessageW(C.byref(msg), None, 0, 0) > 0:
            pass

    def see(self, code, what, at):
        if code == 0 and not at.contents.flags & 1:
            e = at.contents
            self.real(what, (e.pt.x, e.pt.y), pointer(), time.time())
        return user32.CallNextHookEx(None, code, what, at)

    def real(self, what, to, now, t):
        if t - self.since > 1:                              # a nudge of the table adds up to nothing
            self.went, self.since = 0, t
        self.went += abs(to[0] - now[0]) + abs(to[1] - now[1])
        if what != 0x200 or self.went > MOVED:              # 0x200 is a move: anything else is a click or the wheel
            self.taken.set()

def lifeline():
    """Ends this process, hands off the mouse and Ctrl, when stdin closes: Vormir stopped it, quit or crashed."""
    def wait():
        sys.stdin.buffer.read()
        with SENDING:                                       # nothing can press the button again after this
            mouse(*pointer(), UP); key(0x11, up=1); os._exit(1)
    threading.Thread(target=wait, daemon=True).start()


# ---------------------------------------------------------------- finding things
def powershell(code):
    r = subprocess.run(["powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + code],
                       stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", creationflags=0x08000000)
    if r.stderr.strip():
        raise Stop("PowerShell: " + r.stderr.strip()[:300])
    return r.stdout.strip()

def windows():
    return powershell("Get-Process mspaint -ErrorAction SilentlyContinue | Sort-Object StartTime | % { \"$($_.MainWindowHandle)  started $($_.StartTime.ToString('HH:mm:ss'))  $($_.MainWindowTitle)\" }")

UIA = """Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$w=[Windows.Automation.AutomationElement]::FromHandle([IntPtr]%d)
"""

def layout(hwnd):
    """Reads the controls' places. The colour box is not read: opening it through UI Automation froze
    Paint's answers for over a minute. It is always centred in the window, so its places are worked out."""
    raw = powershell(UIA % hwnd + """$w.FindAll('Descendants',[Windows.Automation.Condition]::TrueCondition) | % { $c=$_.Current
      $n = if($c.AutomationId -eq 'image'){'canvas'} elseif($c.AutomationId -eq 'BrushesSplitButton'){'brush'} elseif($c.Name -match '^Edit colou?rs$'){'colours'} elseif($c.AutomationId -eq 'CanvasSizeTextBlock'){'text:'+$c.Name} elseif($c.AutomationId -eq 'ZoomSliderControl'){'zoom:'+$_.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern).Current.Value}
      if($n){ $r=$c.BoundingRectangle; "$n|$([int]$r.X)|$([int]$r.Y)|$([int]$r.Width)|$([int]$r.Height)" } }""")
    found = {}
    for line in raw.splitlines():
        n, *r = line.split("|")
        found[n.split(":")[0]] = (n.split(":", 1)[1] if ":" in n else None, *map(int, r))
    missing = {"canvas", "brush", "colours"} - set(found)
    if missing:
        raise Stop(f"could not find {sorted(missing)}: is the window maximised and the ribbon open?")
    box = lambda n: found[n][1:]
    rect = W.RECT(); user32.GetWindowRect(hwnd, C.byref(rect))
    s = user32.GetDpiForWindow(hwnd) / 96
    left, right = max(0, rect.left), min(SCREEN[0], rect.right)
    cx, cy = (left + right) / 2, (max(0, rect.top) + round(23.2 * s) + min(SCREEN[1], rect.bottom)) / 2
    # Measured at 125 %: OK (764,909), Cancel (1155,909), hex field (1100,253), box centred on (960,554).
    place = lambda dx, dy: (round(cx + dx / 1.25 * s), round(cy + dy / 1.25 * s))
    bx, by, bw, bh = box("brush"); ex, ey, ew, eh = box("colours"); x, y, w, h = box("canvas")
    return dict(scale=s, zoom=float(found["zoom"][0]) if "zoom" in found else None, size=found.get("text", ("?",))[0],
                canvas=(x, y, w, h), bottom=min(y + h, SCREEN[1] - round(TASKBAR * s)),
                brush=(bx + bw // 2 - 1, by + round(16 * s)), brush_edge=(bx + round(33 * s), by - round(3 * s), by + round(5 * s)),
                colours=(ex + ew // 2, ey + eh // 2), ok=place(-196, 355), ok_probe=place(-340, 355), cancel=place(195, 355), hex=place(140, -301),
                park=(bx + bw // 2, SCREEN[1] - round(28 * s)))


def grab(hwnd, x, y, w, h):
    """This part of the screen as the window itself shows it, even where another window or the taskbar lies over it."""
    rect = W.RECT(); user32.GetWindowRect(hwnd, C.byref(rect)); fw, fh = rect.right - rect.left, rect.bottom - rect.top
    for f in (gdi32.CreateCompatibleDC, gdi32.CreateCompatibleBitmap, gdi32.SelectObject): f.restype = C.c_void_p
    mem = C.c_void_p(gdi32.CreateCompatibleDC(W.HDC(DC))); bmp = C.c_void_p(gdi32.CreateCompatibleBitmap(W.HDC(DC), fw, fh)); old = C.c_void_p(gdi32.SelectObject(mem, bmp))
    try:
        if not bmp.value or not user32.PrintWindow(W.HWND(hwnd), mem, 2):      # 2: also what the graphics card draws, as Paint's canvas
            raise Stop("Windows could not picture the Paint window")
        head = (C.c_uint32 * 10)(40, fw, C.c_uint32(-fh).value, 1 | 32 << 16); im = np.zeros((fh, fw, 4), np.uint8)
        gdi32.GetDIBits(mem, bmp, 0, fh, im.ctypes.data_as(C.c_void_p), head, 0)
    finally:
        gdi32.SelectObject(mem, old); gdi32.DeleteObject(bmp); gdi32.DeleteDC(mem)
    x, y = x - rect.left, y - rect.top
    if x < 0 or y < 0 or x + w > fw or y + h > fh: raise Stop("the drawing isn't inside the Paint window now: is it minimised, or was it resized?")
    return im[y:y + h, x:x + w, :3].copy()


# ---------------------------------------------------------------- the hand
class Hand:
    def __init__(self, hwnd, at=None, pace=.001, verify=True, takeover=None):
        self.hwnd, self.pace, self.verify, self.takeover, self.L = hwnd, pace, verify, takeover, layout(hwnd)
        x, y, w, h = self.L["canvas"]
        if self.L["zoom"] not in (None, 100.0):
            raise Stop(f"zoom is {self.L['zoom']} %: set it to 100 % so that a picture pixel is a screen pixel")
        self.at = at
        self.view = w, self.L["bottom"] - y
        self.origin = (x + at[0], y + at[1]) if at else None

    def fit(self, plan, picture=None):
        """Refuses a plan that would draw outside the visible canvas: those clicks would land on Paint or the taskbar."""
        if not any(g["strokes"] for g in plan): raise Stop("this plan has no strokes")
        pts = np.array([q for g in plan for s in g["strokes"] for q in s], float)
        (x0, y0), (x1, y1) = pts.min(0), pts.max(0); vw, vh = self.view
        if not self.origin:
            if not picture:
                raise Stop("this plan doesn't say how big its picture is: give --at X,Y")
            self.at = (vw - picture[0]) // 2, (vh - picture[1]) // 2
            self.origin = self.L["canvas"][0] + self.at[0], self.L["canvas"][1] + self.at[1]
        ax, ay = self.at
        if ax + x0 < 0 or ay + y0 < 0 or ax + x1 > vw or ay + y1 > vh:
            raise Stop(f"the plan covers x {x0:.0f}..{x1:.0f}, y {y0:.0f}..{y1:.0f}; at {self.at} it leaves the {vw}x{vh} pixels in view. "
                       f"Picture width + X may be at most {vw}, height + Y at most {vh}")

    def front(self):
        return user32.GetForegroundWindow() == self.hwnd

    def taken(self):
        if self.takeover and self.takeover.taken.is_set():
            raise Stop("the user moved the mouse")

    def check(self):
        if user32.GetAsyncKeyState(0x1B) & 0x8001:
            raise Stop("Esc pressed")
        self.taken()
        if self.front():
            return
        t = time.time()
        while not self.front():
            if time.time() - t > 300 or user32.GetAsyncKeyState(0x1B) & 0x8001:
                raise Stop("Paint is not in front")
            self.taken(); time.sleep(.2)
        time.sleep(.5)

    def until(self, test, seconds=20):
        t = time.time()
        while not test():
            self.check()
            if time.time() - t > seconds:
                return False
            time.sleep(.03)
        return True

    def click(self, at):
        self.check(); mouse(*at); time.sleep(.04); mouse(*at, DOWN); time.sleep(.03); mouse(*at, UP); time.sleep(.05)

    def box_open(self):
        """The colour box's OK button is bright blue: the only certain sign that the box has really opened."""
        r, g, b = pixel(*self.L["ok_probe"])
        return b > 200 and g > 140 and r < 130

    def brush_held(self):
        x, y0, y1 = self.L["brush_edge"]
        return any(b > 170 and g > 110 and r < 120 for r, g, b in (pixel(x, y) for y in range(y0, y1)))

    def ready(self):
        """Colour box closed and the brush in hand. Without this a stray key once picked up the eraser."""
        if self.box_open():
            self.click(self.L["cancel"]); self.until(lambda: not self.box_open())
        for _ in range(3):
            if self.brush_held():
                return
            self.click(self.L["brush"]); mouse(*self.L["park"]); self.until(self.brush_held, 4)
        if not self.brush_held():
            raise Stop("could not pick up the brush")

    def colour(self, hexa):
        self.click(self.L["colours"])
        if not self.until(self.box_open):                  # Paint may still be finishing strokes: wait for it
            raise Stop("the colour box did not open")
        time.sleep(.22); self.check(); self.click(self.L["hex"])
        key(0x11); key(0x41); key(0x41, up=1); key(0x11, up=1); time.sleep(.03)          # Ctrl+A
        for c in "#" + hexa:
            key(char=ord(c)); key(char=ord(c), up=1); time.sleep(.004)
        time.sleep(.06); key(9); key(9, up=1); time.sleep(.08)                           # Tab: takes the value
        self.click(self.L["ok"])
        if not self.until(lambda: not self.box_open()):
            raise Stop("the colour box did not close")
        time.sleep(.18)

    def size(self, px):
        got = powershell(UIA % self.hwnd + """$c=New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Slider)
          $w.FindAll('Descendants',$c)|?{$_.Current.Name -eq 'Size'}|%%{$p=$_.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern);$p.SetValue(%d);$p.Current.Value}""" % px)
        print("size", px, "->", got, flush=True); time.sleep(.2)

    def stroke(self, pts):
        self.check(); ox, oy = self.origin; p = [(ox + x, oy + y) for x, y in pts]
        if len(p) == 1:
            p.append((p[0][0] + 1, p[0][1]))
        mouse(*p[0]); time.sleep(self.pace); mouse(*p[0], DOWN); time.sleep(self.pace)
        for q in p[1:]:
            self.taken(); mouse(*q); time.sleep(self.pace)
        mouse(*p[-1], UP); time.sleep(self.pace)

    def arrived(self, pts, width, hexa):
        """Reads the canvas where a stroke began, until its colour shows up. Catches a hex that wasn't taken, before
        a whole group is drawn in the wrong colour. Opaque paint at 4 px or more has an exact middle."""
        want = [int(hexa[i:i + 2], 16) for i in (0, 2, 4)]; x, y = self.origin[0] + pts[0][0], self.origin[1] + pts[0][1]; seen = []
        def look():
            seen[:] = [pixel(round(x) + i, round(y) + j) for i in (-1, 0, 1) for j in (-1, 0, 1)]
            return any(max(abs(a - b) for a, b in zip(s, want)) <= 4 for s in seen)
        if not self.until(look, 5):
            raise Stop(f"asked for #{hexa}, but the canvas shows #{'%02x%02x%02x' % seen[4]}. Look at the screen; --no-verify skips this")

    def draw(self, plan, first=0, last=None):
        user32.GetAsyncKeyState(0x1B)
        t0, w, c, n = time.time(), None, None, 0
        i = first
        try:
            self.check(); self.ready()
            for i, g in enumerate(plan[first:last], first):
                if g["size"] != w:
                    w = g["size"]; self.size(w)
                fresh = g["color"] != c
                if fresh:
                    c = g["color"]; self.colour(c)
                self.ready()
                for s in g["strokes"]:
                    p = thin(s); self.stroke(p); n += 1
                    if fresh and self.verify and w >= 4 and np.hypot(p[-1][0] - p[0][0], p[-1][1] - p[0][1]) > 4 * w:
                        fresh = False; mouse(*self.L["park"]); self.arrived(p, w, c)
                print(i, g["layer"], len(g["strokes"]), "%.0fs" % (time.time() - t0), flush=True)
        except Stop as e:
            print(f"STOPPED in group {i}: {e}. Carry on with --from {i}")
            return False
        finally:
            mouse(*pointer(), UP); key(0x11, up=1)         # however it ended, nothing stays pressed
        print("DONE", n, "strokes in %.0fs" % (time.time() - t0))
        return True


def thin(p):
    """Drops points that bend the line by less than half a pixel: fewer mouse moves, same line."""
    return cv2.approxPolyDP(np.array(p, np.float32)[:, None], .45, False)[:, 0].tolist()

def load(path):
    """(groups, (width, height) or None)"""
    with (gzip.open if path.endswith(".gz") else open)(path, "rt") as f:
        d = json.load(f)
    return (d, None) if isinstance(d, list) else (d["groups"], (d["width"], d["height"]))

def costs(plan):
    """Seconds per layer; layers that differ only by a number ("shade 3") are counted together."""
    w, out = None, {}
    for g in plan:
        name = g["layer"].rstrip("0123456789 ") or g["layer"]
        t = COST["colour"] + (g["size"] != w) * COST["size"] + len(g["strokes"]) * COST["stroke"] + sum(len(thin(s)) for s in g["strokes"]) * COST["point"]
        n0, t0 = out.get(name, (0, 0)); out[name] = n0 + len(g["strokes"]), t0 + t; w = g["size"]
    return out

def seconds(plan):
    return sum(t for _, t in costs(plan).values())

def marks():
    tick = lambda y: [[[40 + i * 55, y], [72 + i * 55, y + 12], [82 + i * 55, y]] for i in range(8)]
    rows = [(1, "404040"), (2, "808082"), (4, "b0b0b2"), (8, "d0d0d2"), (16, "909092"), (6, "c0392b"), (6, "2f7f78"), (6, "e6a878")]
    return [dict(layer="marks", size=s, color=c, strokes=tick(40 + i * 45)) for i, (s, c) in enumerate(rows)]


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("do", choices=("windows", "layout", "check", "marks", "draw", "grab")); a.add_argument("plan", nargs="?"); a.add_argument("out", nargs="?")
    a.add_argument("--hwnd", type=int); a.add_argument("--at"); a.add_argument("--from", dest="first", type=int, default=0); a.add_argument("--to", type=int); a.add_argument("--pace", type=float, default=.001); a.add_argument("--no-verify", action="store_true"); a.add_argument("--hand-back", action="store_true")
    o = a.parse_args()
    if o.hand_back:
        lifeline()
    try:
        if o.do == "windows":
            print(windows() or "no Paint window is open"); sys.exit()
        if not o.hwnd:
            sys.exit("give --hwnd (see: paint.py windows)")
        if o.do == "layout":
            print(json.dumps(layout(o.hwnd), indent=1)); sys.exit()
        plan, picture = (marks(), (520, 420)) if o.do == "marks" else load(o.plan)
        hand = Hand(o.hwnd, tuple(map(int, o.at.split(","))) if o.at else None, o.pace, not o.no_verify, Takeover() if o.hand_back else None); hand.fit(plan, picture)
        if o.do == "grab":
            if not picture: raise Stop("this plan doesn't say how big its picture is, so it can't be grabbed")
            im = grab(o.hwnd, *hand.origin, *picture); cv2.imwrite(o.out, im); print(f"{o.out}: {im.shape[1]}x{im.shape[0]}"); sys.exit()
        print(f"{len(plan)} groups, {sum(len(g['strokes']) for g in plan)} strokes, about {seconds(plan[o.first:o.to]):.0f} s, picture corner at {hand.at} on the canvas", flush=True)
        if o.do == "check":
            for name, (n, t) in sorted(costs(plan[o.first:o.to]).items(), key=lambda c: -c[1][1]):
                print(f"  {t:5.0f} s  {n:6d} strokes  {name}")
        else:
            sys.exit(0 if hand.draw(plan, o.first, o.to) else 1)
    except Stop as e:
        sys.exit(f"STOPPED: {e}")
~~~

## scripts/picture.py

<!-- file: scripts/picture.py -->
~~~python
"""Turns any picture into a stroke plan for paint.py, by itself: photo, painting, drawing, logo, cartoon, screenshot.

  py -3.12 picture.py plan IMAGE WORKDIR --hwnd H [--minutes 5] [--focus x0,y0,x1,y1]... [--crop x0,y0,x1,y1] [--paper]
  py -3.12 picture.py fix WORKDIR --hwnd H [--minutes 1.5] [--focus ...]        after drawing: repairs what differs

plan writes target.png (the picture at drawing size), plan.json (for paint.py draw), preview.png (what Paint will show) and
compare.jpg (target, preview, and where they differ), and prints how close they are. fix looks at the real canvas instead of
starting from white paper, says how close the drawing came, and writes fix.json, fix.png and compare.jpg. --hwnd is the
Paint window: the picture is made as big as its canvas shows (--size WxH instead works without Paint). --focus, up to
several times, gives a face, eyes or a sign three times the care. --focus and --crop are in the pixels of IMAGE. --paper
is for a photo or scan of a pencil drawing: the paper becomes white and the lines grey.

How: the picture is painted in coats, wide brush to fine. Each coat reduces it to a few colours, and every patch of one colour
becomes a long zigzag along the grain of the picture, then its edge. Last come thin lines along hair, outlines and folds. Every candidate
stroke is worth (how much nearer it brings the canvas to the picture) / (seconds it takes in Paint), and the best are
taken until the time is used up. So the minutes always go where the eye would see the difference.
"""
import argparse, json, os, sys

import cv2
import numpy as np

from strokes import Sketch, follow, grain, thin, tones, zigzag

SIZE = 1280, 765                                          # fits the canvas in view on a 1920x1080 screen at 125 %
COLOUR, WIDTH, STROKE, POINT = 1.14, .61, .0116, .00145   # seconds in Paint, measured (see paint.py)
POWER = 1.3                                               # above 1: one big mistake counts for more than many small ones
# what, brush, colours, share of the time; for a coat also the blur of the picture and the smallest patch in px
STEPS = (("ground", 16, 1, .05, 3, 1500), ("coat", 16, 12, .10, 5, 250), ("coat", 8, 18, .14, 2.5, 60), ("coat", 4, 24, .18, 1.1, 14), ("coat", 2, 28, .22, .4, 4),
         ("lines", 2, 14, .08), ("lines", 1, 18, .12), ("coat", 1, 28, .16, .01, 2))


def lab(im):
    return cv2.cvtColor(im.astype(np.float32) / 255, cv2.COLOR_BGR2LAB)

def apart(a, b):
    return np.sqrt(((a - b) ** 2).sum(-1))

def wrong(off):
    """How much a colour difference matters: a big one far more than many small ones, as to the eye."""
    return off ** POWER / 10 ** (POWER - 1)

def cost(p):
    return STROKE + POINT * len(p)

def load(path, crop=None, size=SIZE, white=255):
    """The picture as BGR at drawing size, see-through parts on white paper; and its scale and corner."""
    im = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_UNCHANGED)
    if im is None: sys.exit(f"STOPPED: {path} is not a picture OpenCV can read")
    if im.dtype == np.uint16: im = (im / 257).astype(np.uint8)
    if im.ndim == 2: im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    if im.shape[2] == 4:
        a = im[..., 3:].astype(np.float32) / 255; im = (im[..., :3] * a + white * (1 - a)).round().astype(np.uint8)
    x0, y0, x1, y1 = crop or (0, 0, im.shape[1], im.shape[0]); im = im[max(0, y0):y1, max(0, x0):x1]; h, w = im.shape[:2]
    k = min(size[0] / w, size[1] / h); to = max(8, round(w * k)), max(8, round(h * k))
    return cv2.resize(im, to, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC), k, (max(0, x0), max(0, y0))


class Painter:
    def __init__(self, target, under=None, focus=(), seed=5):
        self.t, (self.h, self.w) = target, target.shape[:2]
        self.s = Sketch(self.w, self.h, under, seed); self.lab = lab(target)
        g = cv2.cvtColor(target, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255; self.fine = grain(g, .8, 2.5)
        c, s = grain(g, 1.5, 8); self.turn = np.stack([c * c - s * s, 2 * c * s], -1).astype(np.float32)     # doubled angle: can be averaged
        self.weight = np.ones((self.h, self.w), np.float32)
        for x0, y0, x1, y1 in focus:
            cv2.ellipse(self.weight, (int((x0 + x1) / 2), int((y0 + y1) / 2)), (max(1, int((x1 - x0) * .6)), max(1, int((y1 - y0) * .6))), 0, 0, 360, 3.0, -1)
        if focus: self.weight = cv2.GaussianBlur(self.weight, (0, 0), 15)
        self.spent = 0.

    def off(self, goal=None):
        return apart(self.lab if goal is None else goal, lab(self.s.view))

    def palette(self, px, n, weight=None):
        """The n colours that stand for these pixels best, pale to dark, in Lab, and as hex."""
        rng = self.s.rng; p = None if weight is None else weight / weight.sum(); cv2.setRNGSeed(3)
        px, p = (px, p) if len(px) > 1 else (px.repeat(2, 0), None); pick = px[rng.choice(len(px), min(len(px), 30000), p=p)].astype(np.float32); n = min(n, len(np.unique(pick.round(1), axis=0)))
        _, mine, cen = cv2.kmeans(pick, n, None, (3, 40, .2), 2, cv2.KMEANS_PP_CENTERS)
        for k in range(n):                                 # a flat colour, as in a logo, is taken exactly and not as an average
            own = pick[mine[:, 0] == k]; val, cnt = np.unique(own.round(1), axis=0, return_counts=True)
            if len(own) and cnt.max() > .25 * len(own): cen[k] = val[cnt.argmax()]
        cen = cen[np.argsort(-cen[:, 0])]
        rgb = (cv2.cvtColor(cen[None], cv2.COLOR_LAB2RGB)[0].clip(0, 1) * 255).round().astype(np.uint8)
        return lab(rgb[None, :, ::-1])[0], ["%02x%02x%02x" % tuple(c) for c in rgb]

    def take(self, name, width, names, offers, share):
        """offers: [(colour number, worth, seconds, strokes)]. Takes the best until the seconds are used; a colour only comes
        in if its strokes also pay for changing to it. Pale to dark."""
        left = share - WIDTH; best = {}
        for o in offers: best.setdefault(o[0], []).append(o)
        def pays(o): return o[1] / o[2]
        rank = sorted(offers, key=pays, reverse=True); used, floor = 0, 0
        seen = set()
        for o in rank:                                     # the price of a second: what the last thing that fits is worth
            used += o[2] + (COLOUR if o[0] not in seen else 0); seen.add(o[0])
            if used > left: floor = pays(o); break
        for k in sorted(best):
            keep = [o for o in best[k] if pays(o) >= floor]; t = sum(o[2] for o in keep)
            if not keep or sum(o[1] for o in keep) < floor * (t + COLOUR) or t + COLOUR > left * 1.05: continue
            self.s.lay(f"{name} {k}", width, [(q, names[k]) for o in keep for q in o[3]]); left -= t + COLOUR; self.spent += t + COLOUR
        self.spent += WIDTH

    def patch(self, m, width, angle):
        """One patch as strokes: round its edge with the brush inside it, then zigzags over the middle."""
        core = cv2.erode(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (width, width))) if width > 1 else m; out = []
        for c in cv2.findContours(core, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)[0]:
            c = c[:, 0].astype(np.float32); out.append(thin(np.vstack([c, c[:1]])) if len(c) > 2 else np.vstack([c, c[-1:] + (1, 0)]))
        r = max(1, round(width * .6)); mid = cv2.erode(core, np.ones((2 * r + 1,) * 2, np.uint8))
        if mid.any(): out += [thin(q) for q in zigzag(mid, width, angle)]
        return out

    def ground(self, n, width, colours, share, blur, least):
        """One quick coat in the picture's middle colour under everything that isn't paper, so no white flecks show through."""
        goal = lab(cv2.GaussianBlur(self.t, (0, 0), blur)); m = ((apart(self.lab, lab(self.s.view)) > 6) & (apart(goal, lab(self.s.view)) > 6)).astype(np.uint8) * 255
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)); cnt, labels, stat, _ = cv2.connectedComponentsWithStats(m)
        m = np.isin(labels, [i for i in range(1, cnt) if stat[i, 4] >= least]).astype(np.uint8) * 255
        if not m.any(): return
        _, names = self.palette(np.median(self.lab[m > 0], 0)[None].repeat(9, 0), 1)
        m = cv2.copyMakeBorder(m, 1, 1, 1, 1, cv2.BORDER_CONSTANT); st = [q - 1 for q in self.patch(m, width, -58)]; t = sum(map(cost, st))
        if t < share: self.s.lay("ground", width, [(q, names[0]) for q in st]); self.spent += t + COLOUR + WIDTH

    def coat(self, n, width, colours, share, blur, least):
        goal = lab(cv2.GaussianBlur(self.t, (0, 0), blur)); off = self.off(goal); need = cv2.blur(off, (width, width)) > 2
        if not need.any(): return
        cen, names = self.palette(goal[need], colours, wrong(off * self.weight)[need]); d = np.stack([apart(goal, c) for c in cen]); near = d.argmin(0).astype(np.uint8)
        if width > 2: near = cv2.medianBlur(near, min(15, width | 1))          # specks go to their neighbours, so no holes are left
        # What a patch is worth is measured against the sharp picture, so a blurred edge can't smear over its neighbour.
        gain = (wrong(self.off()) - wrong(apart(self.lab, cen[near]))) * self.weight; need &= cv2.blur(gain, (3, 3)) > .5; free = self.off() > 1.5; offers = []; spread = max(0, width // 3)
        for k in range(len(names)):
            m = ((near == k) & need).astype(np.uint8)
            if width > 2: m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((width + 1,) * 2, np.uint8)) & (near == k) & free
            cnt, labels, stat, _ = cv2.connectedComponentsWithStats(m, connectivity=4); worth = np.bincount(labels.ravel(), gain.ravel(), cnt)
            for i in range(1, cnt):
                x, y, w, h, area = stat[i]
                if area >= least: offers.append((k, worth[i], STROKE * 1.5 + POINT * (8 + area / width / 12), i, labels, (x, y, w, h)))
        offers.sort(key=lambda o: -o[1] / o[2]); made, t = [], 0
        for k, worth, guess, i, labels, (x, y, w, h) in offers:
            if t > share * 1.6: break
            p = width + spread + 2; x0, y0, x1, y1 = max(0, x - p), max(0, y - p), min(self.w, x + w + p), min(self.h, y + h + p); cut = np.s_[y0:y1, x0:x1]
            m = (labels[cut] == i).astype(np.uint8); ax, ay = self.turn[cut][m > 0].mean(0); angle = np.degrees(np.arctan2(ay, ax)) / 2 if np.hypot(ax, ay) > .25 else -58
            if spread: m = cv2.dilate(m, np.ones((2 * spread + 1,) * 2, np.uint8)) & (near[cut] >= k) & free[cut]      # under its darker neighbours, never over what is right already
            m = cv2.copyMakeBorder(m.astype(np.uint8) * 255, 1, 1, 1, 1, cv2.BORDER_CONSTANT)
            st = [q + (x0 - 1, y0 - 1) for q in self.patch(m, width, angle)]
            if st: c = sum(map(cost, st)); made.append((k, worth, c, st)); t += c
        self.take(f"coat {n}", width, names, made, share)

    def lines(self, n, width, colours, share, weakest=5):
        """Thin lines where the canvas is still off, from the worst place on, each along the grain while the colour holds."""
        off = self.off() * self.weight; soft = cv2.blur(off, (width, width)) if width > 1 else off; used = np.zeros((self.h, self.w), np.uint8); found, t = [], 0
        peak = soft >= cv2.dilate(soft, np.ones((3, 3), np.uint8)) - .5; ys, xs = np.where(peak & (soft > weakest)); order = np.argsort(-soft[ys, xs]); L = self.lab
        for i in order:
            if t > share * 1.7: break
            x, y = int(xs[i]), int(ys[i])
            if used[y, x]: continue
            c = L[y, x]; ok = lambda a, b: not used[int(b), int(a)] and soft[int(b), int(a)] > weakest * .7 and abs(L[int(b), int(a)] - c).sum() < 16
            p = np.array(follow(x, y, self.fine, 1.5, 60, ok), np.float32)
            if len(p) < 3: continue
            cv2.polylines(used, [p.round().astype(np.int32)], False, 1, width); q = thin(p); ix = p[:, 1].astype(int), p[:, 0].astype(int)
            found.append((q, L[ix].mean(0), ix)); t += cost(q)
        if not found: return
        cen, names = self.palette(np.array([f[1] for f in found]), colours); offers = []; raw = off
        for q, c, ix in found:
            k = int(apart(cen, c).argmin()); worth = float((wrong(raw[ix]) - wrong(apart(L[ix], cen[k]) * self.weight[ix])).sum()) * 1.5 * width
            if worth > 0: offers.append((k, worth, cost(q), [q]))
        self.take(f"lines {n}", width, names, offers, share)

    def paint(self, seconds):
        self.few = min(1, (seconds / 300) ** .8)           # in a short drawing, changing colours would eat all the time
        for n, step in enumerate(STEPS):
            self.step(n, step, (seconds - self.spent) * step[3] / sum(q[3] for q in STEPS[n:]))      # what an easy step leaves over goes to the rest
        for n, step in enumerate((STEPS[4], STEPS[6], STEPS[7], STEPS[6]), len(STEPS)):             # and what is left at the end to more detail
            self.step(n, step, seconds - self.spent)

    def step(self, n, step, share):
        what, width, colours, _, *more = step
        if share < 4: return
        getattr(self, what)(n, width, max(3, round(colours * self.few)), share, *more)
        print(f"{what} {width} px: {self.spent:.0f} s, colour off by {self.off().mean():.2f}", flush=True)


def likeness(a, b):
    """(mean colour difference in Lab: 2 can just be seen, structure 0..1 where 1 is the same picture)"""
    x, y = [cv2.cvtColor(i, cv2.COLOR_BGR2GRAY).astype(np.float32) for i in (a, b)]; g = lambda i: cv2.GaussianBlur(i, (0, 0), 1.5)
    mx, my = g(x), g(y); sx, sy, sxy = g(x * x) - mx * mx, g(y * y) - my * my, g(x * y) - mx * my
    return float(apart(lab(a), lab(b)).mean()), float(((2 * mx * my + 6.5) * (2 * sxy + 58.5) / ((mx * mx + my * my + 6.5) * (sx + sy + 58.5))).mean())

def compare(path, target, view, focus=()):
    """target with the focus boxes, view and the difference (bright is wrong) in one picture, small enough to look at."""
    heat = cv2.applyColorMap((np.clip(cv2.blur(apart(lab(target), lab(view)), (5, 5)) / 40, 0, 1) * 255).astype(np.uint8), cv2.COLORMAP_INFERNO)
    target = target.copy()
    for b in focus: cv2.rectangle(target, (int(b[0]), int(b[1])), (int(b[2]), int(b[3])), (255, 0, 255), 2)
    im = (np.hstack if target.shape[1] < target.shape[0] * 1.2 else np.vstack)([target, view, heat]); k = min(1, 1900 / max(im.shape))
    cv2.imwrite(path, cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 85])

def close(target, view):
    return "colour off by %.1f (2 can just be seen), structure %.0f %% the same" % (likeness(target, view)[0], likeness(target, view)[1] * 100)

def canvas(hwnd, size=None):
    """Without size: how big a picture the canvas in view has room for. With it: what the canvas shows where paint.py puts that picture."""
    import paint
    L = paint.layout(hwnd); x, y, w, h = L["canvas"]; h = L["bottom"] - y
    if size is None: return w - 6, h - 6
    if size[0] > w or size[1] > h: raise paint.Stop("the canvas in view is now smaller than the drawing: maximise Paint again")
    return paint.grab(hwnd, x + (w - size[0]) // 2, y + (h - size[1]) // 2, *size)

def main(o):
    o.about = ""; os.makedirs(o.folder, exist_ok=True); where = f"{o.folder}/target.json"; under = None
    if o.do == "plan":
        target, k, corner = load(o.image, o.crop, o.size or (canvas(o.hwnd) if o.hwnd else SIZE))
        o.about = f"One pixel of the picture is drawn as {k:.2f} px; focus and crop count in the picture's own pixels."
        if o.paper: target = cv2.cvtColor((tones(target) * 255).astype(np.uint8), cv2.COLOR_GRAY2BGR)
        cv2.imwrite(f"{o.folder}/target.png", target); json.dump(dict(scale=k, corner=corner), open(where, "w"))
    else:
        if not os.path.exists(where): sys.exit(f"STOPPED: {o.folder} holds no plan made by picture.py plan")
        target = cv2.imread(f"{o.folder}/target.png"); d = json.load(open(where)); k, corner = d["scale"], d["corner"]
        under = cv2.imread(o.canvas) if o.canvas else canvas(o.hwnd, target.shape[1::-1]) if o.hwnd else None
        if under is None or under.shape != target.shape: sys.exit("STOPPED: give --hwnd, or --canvas with a picture of the canvas exactly as big as target.png")
        cv2.imwrite(f"{o.folder}/canvas.png", under); print("The drawing in Paint now:", close(target, under), flush=True)
    focus = [((x0 - corner[0]) * k, (y0 - corner[1]) * k, (x1 - corner[0]) * k, (y1 - corner[1]) * k) for x0, y0, x1, y1 in o.focus]
    p = Painter(target, under, focus); p.paint(o.minutes * 60); name, picture = ("plan", "preview") if o.do == "plan" else ("fix", "fix")
    compare(f"{o.folder}/compare.jpg", target, p.s.view, focus)
    if not p.s.plan: sys.exit("STOPPED: the picture is blank, so there is nothing to draw" if o.do == "plan" else "DONE nothing left to repair that is worth the time")
    json.dump(dict(width=p.w, height=p.h, groups=p.s.plan), open(f"{o.folder}/{name}.json", "w")); cv2.imwrite(f"{o.folder}/{picture}.png", p.s.view)
    print(f"DONE {os.path.abspath(o.folder)}{os.sep}{name}.json: {len(p.s.plan)} groups, {sum(len(g['strokes']) for g in p.s.plan)} strokes, about {p.spent:.0f} s to draw. It will be {close(target, p.s.view)}. " + o.about)

if __name__ == "__main__":
    a = argparse.ArgumentParser(); box = lambda s: tuple(int(float(v)) for v in s.split(",")); sub = a.add_subparsers(dest="do", required=True)
    p = sub.add_parser("plan"); p.add_argument("image"); p.add_argument("folder"); p.add_argument("--crop", type=box); p.add_argument("--size", type=lambda s: tuple(map(int, s.lower().split("x")))); p.add_argument("--minutes", type=float, default=5); p.add_argument("--paper", action="store_true")
    f = sub.add_parser("fix"); f.add_argument("folder"); f.add_argument("--canvas"); f.add_argument("--minutes", type=float, default=1.5)
    for q in (p, f): q.add_argument("--focus", type=box, action="append", default=[]); q.add_argument("--hwnd", type=int)
    try: main(a.parse_args())
    except RuntimeError as e: sys.exit(f"STOPPED: {e}")
~~~

## scripts/strokes.py

<!-- file: scripts/strokes.py -->
~~~python
"""Turns a picture, or an idea, into brush strokes for paint.py, with a preview of exactly what Paint will show.

Everything works in picture pixels. A stroke is a list of (x, y). Colours are a grey 0..1 (0 black, 1 paper)
or "rrggbb". A Sketch keeps the plan and paints the preview as you go, so later strokes cover earlier ones,
as they will in Paint. `py -3.12 strokes.py grid REF OUT --crop x0,y0,x1,y1 --width 1280` enlarges a reference and draws a
grid on it for reading coordinates.
"""
import argparse, json

import cv2
import numpy as np
from scipy.interpolate import CubicSpline


def thin(p):
    """Drops points that bend the line by less than half a pixel, as paint.py does before it draws."""
    return cv2.approxPolyDP(np.asarray(p, np.float32)[:, None], .45, False)[:, 0]

def brush(view, p, colour, width):
    """Paints one stroke the way Paint's round brush does, into a BGR picture. Fitted to a real canvas of 6,465 strokes: 94 % of
    its pixels come out exactly. Points land on whole pixels; up to 5 px the edge is hard and the line half a pixel wider than
    its number; from 6 px the edge is blended; odd widths sit half a pixel up and left."""
    hard = width < 6; q = np.floor(thin(p) + .5)
    if len(q) == 1: q = np.vstack([q, q + (1, 0)])
    pad = width // 2 + 2; h, w = view.shape[:2]; x0, y0 = q.min(0).astype(int) - pad; x1, y1 = q.max(0).astype(int) + pad + 1; S = 4
    m = np.zeros(((y1 - y0) * S, (x1 - x0) * S), np.uint8); at_ = (q - (x0, y0) + (0 if width % 2 else .5)) * S - .5
    cv2.polylines(m, [np.round(at_ * 16).astype(np.int32)], False, 255, width * S + (2 if hard else 0), cv2.LINE_8, 4)
    a0, b0, a1, b1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    if a1 <= a0 or b1 <= b0: return
    cut, t = np.s_[b0 - y0:b1 - y0, a0 - x0:a1 - x0], view[b0:b1, a0:a1]
    if hard: t[(m[2::S, 2::S] > 0)[cut]] = colour
    else:
        a = cv2.resize(m, (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA)[cut]; on = a > 0; k = a[on][:, None] / 255.
        t[on] = np.round(t[on] * (1 - k) + np.array(colour) * k)

class Sketch:
    def __init__(self, w, h, under=None, seed=5):
        """under: a preview (image or path) this plan is drawn on top of, for a second pass."""
        self.w, self.h, self.plan, self.rng = w, h, [], np.random.default_rng(seed)
        self.view = np.full((h, w, 3), 255, np.uint8) if under is None else (cv2.imread(under) if isinstance(under, str) else under.copy())

    def mirror(self, points, side, middle=None):
        """Half a symmetric subject: points as (distance out from the middle line, y), side -1 left or +1 right."""
        p = np.array(points, float); return np.stack([(self.w / 2 if middle is None else middle) + side * p[:, 0], p[:, 1]], 1)

    def closeup(self, path, x0, y0, x1, y1, zoom=2.5):
        """Saves an enlarged piece of the preview: look at the focal point before drawing."""
        cv2.imwrite(path, cv2.resize(self.view[y0:y1, x0:x1], None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC))

    def lay(self, name, width, strokes, pencils=10, dark_last=True):
        """strokes: [(points, colour)]. Greys are gathered into at most `pencils` shades, since every colour
        change costs about 1.1 s in Paint, and laid from pale to dark; for pale hairs over dark ones pass dark_last=False. Hex colours keep their given order."""
        groups, greys = {}, np.array([c for _, c in strokes if not isinstance(c, str)])
        if len(greys):
            shades = np.unique(np.quantile(greys, np.linspace(0, 1, pencils * 2 + 1)[1::2]))
        for p, c in strokes:
            if not isinstance(c, str):
                v = int(round(float(shades[np.argmin(abs(shades - c))]) * 255)); c = "%02x%02x%02x" % (v, v, min(255, v + 2))   # a breath of blue: graphite
            groups.setdefault(c, []).append(p)
        order = sorted(groups, key=lambda c: int(c[:2], 16), reverse=dark_last) if len(greys) else list(groups)
        for c in order:
            bgr = tuple(int(c[i:i + 2], 16) for i in (4, 2, 0))
            for p in groups[c]:
                brush(self.view, p, bgr, int(width))
            self.plan.append(dict(layer=name, size=int(width), color=c, strokes=[[[round(float(x), 1), round(float(y), 1)] for x, y in p] for p in groups[c]]))

    def save(self, plan, preview):
        json.dump(dict(width=self.w, height=self.h, groups=self.plan), open(plan, "w")); cv2.imwrite(preview, self.view)
        print(len(self.plan), "groups", sum(len(g["strokes"]) for g in self.plan), "strokes")


# ---------------------------------------------------------------- reading a reference
def tones(image, cut=.035, contrast=1.22):
    """A photo of a drawing as 0..1 darkness with the paper at exactly 1: divides by the local paper shade, so
    uneven light goes, forgives the first `cut` of grey (paper grain), and strengthens the rest."""
    g = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32) if image.ndim == 3 else image.astype(np.float32)
    h, w = g.shape
    paper = cv2.morphologyEx(cv2.resize(g, (w // 4, h // 4)), cv2.MORPH_CLOSE, np.ones((61, 61)))
    paper = cv2.resize(cv2.GaussianBlur(paper, (0, 0), 30), (w, h))
    t = np.clip(g / paper * 1.02, 0, 1); t = 1 - np.clip((1 - t) - cut, 0, 1) * contrast
    return cv2.bilateralFilter(np.clip(t, .05, 1).astype(np.float32), 9, .10, 4)

def grain(tone, fine=1.2, broad=5):
    """The direction hair, fur or wood runs at every pixel (structure tensor): (cos, sin)."""
    b = cv2.GaussianBlur(tone, (0, 0), fine); gx, gy = cv2.Sobel(b, cv2.CV_32F, 1, 0), cv2.Sobel(b, cv2.CV_32F, 0, 1)
    s = lambda a: cv2.GaussianBlur(a, (0, 0), broad)
    a, b, c = s(gx * gx), s(gx * gy), s(gy * gy); th = .5 * np.arctan2(2 * b, a - c) + np.pi / 2
    return np.cos(th), np.sin(th)

def at(a, x, y):
    return a[min(a.shape[0] - 1, max(0, int(y))), min(a.shape[1] - 1, max(0, int(x)))]

def follow(x, y, flow, step, n, ok):
    """Walks both ways from (x, y) along a direction field: at most n steps each way, stops where ok(x, y) fails
    or the line would turn sharply. Half of each new direction is the old one, so it never jitters."""
    h, w = flow[0].shape
    def go(sign):
        p, px, py = [], x, y; dx, dy = sign * at(flow[0], x, y), sign * at(flow[1], x, y)
        for _ in range(n):
            a, b = at(flow[0], px, py), at(flow[1], px, py)
            if a * dx + b * dy < 0: a, b = -a, -b
            if a * dx + b * dy < .6: break
            dx, dy = .5 * dx + .5 * a, .5 * dy + .5 * b; m = np.hypot(dx, dy); dx, dy = dx / m, dy / m
            px, py = px + dx * step, py + dy * step
            if not (1 <= px < w - 1 and 1 <= py < h - 1) or not ok(px, py): break
            p.append((px, py))
        return p
    return go(-1)[::-1] + [(x, y)] + go(1)

def region(w, h, *polygons):
    m = np.zeros((h, w), np.uint8); cv2.fillPoly(m, [np.array(p, np.int32) for p in polygons], 255); return m

def oval(w, h, *ovals):
    """ovals: (cx, cy, rx, ry)"""
    m = np.zeros((h, w), np.uint8)
    for cx, cy, rx, ry in ovals: cv2.ellipse(m, (int(cx), int(cy)), (int(rx), int(ry)), 0, 0, 360, 255, -1)
    return m


# ---------------------------------------------------------------- tone: the soft underpainting
def zigzag(mask, width, angle=-58, gap=None):
    """Fills a mask with as few strokes as possible: long back-and-forth lines at a pencil's slant. A row joins the
    row above only where the link stays inside the mask (90 % of 12 samples), otherwise a new stroke starts."""
    h, w = mask.shape; gap = gap or width * .86
    M = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1); r = int(np.hypot(w, h)) + 8; M[:, 2] += (r / 2 - w / 2, r / 2 - h / 2)
    m = cv2.warpAffine(mask, M, (r, r), flags=cv2.INTER_NEAREST); back = cv2.invertAffineTransform(M); live, done = [], []
    for y in np.arange(1, r - 1, gap):
        d = np.diff(np.concatenate([[0], (m[int(y)] > 0).astype(np.int8), [0]])); runs = list(zip(np.where(d == 1)[0], np.where(d == -1)[0] - 1)); new = []
        for q, (x0, x1) in live:
            joined = None
            for i, (u, v) in enumerate(runs):
                if u > x1 or v < x0: continue
                to = u if q[-1][2] == 0 else v                # carry on from the side the pencil is already on
                link = np.linspace(q[-1][0], to, 12).astype(int)
                if (m[np.linspace(q[-1][1], y, 12).astype(int), link] > 0).mean() > .9: joined = i; break
            if joined is None: done.append(q); continue
            u, v = runs.pop(joined); q += [(u, y, 0), (v, y, 1)] if q[-1][2] == 0 else [(v, y, 1), (u, y, 0)]; new.append((q, (u, v)))
        live = new + [([(u, y, 0), (v, y, 1)], (u, v)) for u, v in runs]
    out = [np.array([(x, y) for x, y, _ in q], float) for q in done + [q for q, _ in live]]
    return [t @ back[:, :2].T + back[:, 2] for t in out]

def fill(mask, width, angle=-58):
    """A mask filled with zigzags and then drawn round its edge, with the brush kept inside the shape."""
    core = cv2.erode(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (width, width))); out = zigzag(core, width, angle)
    for c in cv2.findContours(core, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]:
        c = c[:, 0].astype(float); out.append(np.vstack([c[::2], c[:1]]))
    return [q for q in out if len(q) > 1]

def tidy(mask, least):
    """Removes specks: the small islands that cost a stroke and read as dirt."""
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)); n, lab, stat, _ = cv2.connectedComponentsWithStats(mask)
    small = [i for i in range(1, n) if stat[i, 4] < least]
    return np.where(np.isin(lab, small), 0, mask).astype(np.uint8)

LEVELS = (.972, .945, .915, .88, .84, .80, .75, .69, .62, .54, .45, .35, .25)
WIDTHS = (9, 9, 8, 7, 6, 6, 5, 5, 4, 4, 3, 3, 3)

def shade(sketch, tone, levels=LEVELS, widths=WIDTHS, blur=2.2, least=(260, 110, 60), last=.16):
    """The underpainting: for each level from pale to dark, everything at least that dark is filled again. Each
    level covers the middle of the one before, so there are no gaps and the steps read as soft shading.
    least: the smallest patch kept, in px, for levels 0-2, 3-6 and the rest. Striped or furry tone breaks into thousands
    of patches: raise these, blur the tone first, or use fewer levels. last: the level after the last, for its grey."""
    r = cv2.GaussianBlur(tone, (0, 0), blur)
    for k, (t, w) in enumerate(zip(levels, widths)):
        m = tidy((r < t).astype(np.uint8) * 255, least[0] if k < 3 else least[1] if k < 7 else least[2])
        v = (t + (levels[k + 1] if k + 1 < len(levels) else last)) / 2
        sketch.lay(f"shade {k}", w, [(q, v) for q in fill(m, w, -58 + (k % 2) * 9)], 1)

def _lab(im):
    return cv2.cvtColor(im.astype(np.float32) / 255, cv2.COLOR_BGR2LAB)

def _palette(sketch, px, colours):
    cv2.setRNGSeed(3); pick = px[sketch.rng.choice(len(px), min(len(px), 40000), replace=False)]; colours = min(colours, len(pick))
    _, _, cen = cv2.kmeans(pick.astype(np.float32), colours, None, (3, 40, .2), 2, cv2.KMEANS_PP_CENTERS); cen = cen[np.argsort(-cen[:, 0])]
    rgb = (cv2.cvtColor(cen[None], cv2.COLOR_LAB2RGB)[0].clip(0, 1) * 255).round().astype(int)
    return cen, ["%02x%02x%02x" % tuple(c) for c in rgb]

# (colours, brush, blur, spread, smallest patch, wrongness in Lab that still needs paint)
COATS = ((8, 14, 7, 9, 200, 0), (22, 6, 2, 3, 60, 3), (26, 3, .8, 1, 14, 5), (26, 2, .01, 0, 6, 8))

def flats(sketch, image, coats=COATS, keep=None):
    """A colour picture as paint, wide brush to fine. Each coat reduces the picture to a few colours (k-means in
    Lab) and fills each colour's own patches, light to dark, only where the canvas is still that far off. Patches
    spread a little under their darker neighbours, so no white shows between them. keep: a mask to stay inside.
    Reads sketch.view, so call it first, or after what it should sit on."""
    h, w = image.shape[:2]
    for n, (colours, width, blur, spread, least, wrong) in enumerate(coats):
        lab = _lab(cv2.GaussianBlur(image, (0, 0), blur)); off = np.linalg.norm(lab - _lab(sketch.view), axis=2); need = cv2.blur(off, (width, width)) > wrong
        if keep is not None: need &= keep > 0
        if not need.any(): continue
        cen, names = _palette(sketch, lab[need], colours); near = np.argmin(np.stack([((lab - c) ** 2).sum(2) for c in cen]), 0); disc = np.ones((2 * spread + 1,) * 2, np.uint8)
        for k, name in enumerate(names):
            m = tidy(((near == k) & need).astype(np.uint8) * 255, least) if least > 20 else ((near == k) & need).astype(np.uint8) * 255
            if spread: m = cv2.dilate(m, disc) & ((near >= k).astype(np.uint8) * 255)
            if keep is not None: m &= keep
            st = fill(m, width, -58 + (k % 2) * 9)
            if st: sketch.lay(f"coat {n} {k}", width, [(q, name) for q in st])

def hatch(sketch, tone, inside, count=850, lo=.50, hi=.955, angle=-1.02, darker=(-.05, -.035, -.02), pencils=7):
    """Short parallel 1 px lines over the skin, each a little darker than what is under it. They melt the steps of
    the shading and give it the look of pencil. Only darker ones: paler ones read as scratches."""
    r, rng, st = cv2.GaussianBlur(tone, (0, 0), 4), sketch.rng, []; inside = cv2.erode((inside > 0).astype(np.uint8), np.ones((9, 9))) > 0
    for _ in range(count * 8):
        if len(st) >= count: break
        x, y = rng.uniform(4, sketch.w - 4), rng.uniform(4, sketch.h - 4); v = float(at(r, x, y))
        if not at(inside, x, y) or not lo < v < hi: continue
        a, l = angle + rng.normal(0, .05), rng.uniform(9, 20); p = [(x - l * np.cos(a) * k, y - l * np.sin(a) * k) for k in (-.5, 0, .5)]
        if any(not at(inside, *q) or abs(at(r, *q) - v) > .07 for q in p): continue
        st.append((p, float(np.clip(v + rng.choice(darker), .3, .98))))
    sketch.lay("hatching", 1, st, pencils)


# ---------------------------------------------------------------- line
def ridges(sketch, tone, skip=None, blur=2.4, strong=.07, weak=.045, shortest=9):
    """Finds the drawn outlines of a reference and traces each as one smooth line, twice: 2 px, then a darker 1 px
    with a slight shake, as a hand goes over a line. skip: a mask of places that get their own treatment."""
    h, w = tone.shape; skip = np.zeros((h, w), np.uint8) if skip is None else skip; b = cv2.GaussianBlur(tone, (0, 0), blur)
    xx, yy, xy = [cv2.Sobel(b, cv2.CV_32F, *k, ksize=5) for k in ((2, 0), (0, 2), (1, 1))]
    lam = (xx + yy) / 2 + np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2); th = .5 * np.arctan2(2 * xy, xx - yy)
    nx, ny = np.cos(th).astype(np.float32), np.sin(th).astype(np.float32); flow = (-np.sin(th), np.cos(th)); gy, gx = np.mgrid[0:h, 0:w].astype(np.float32)
    s1, s2 = [cv2.remap(lam, gx + k * nx, gy + k * ny, cv2.INTER_LINEAR) for k in (1.5, -1.5)]; peak = lam.max()
    ys, xs = np.where((lam >= s1) & (lam >= s2) & (lam > peak * strong) & (skip == 0)); used = np.zeros((h, w), np.uint8); first, second = [], []
    for i in np.argsort(-lam[ys, xs]):
        x, y = float(xs[i]), float(ys[i])
        if used[int(y), int(x)]: continue
        p = follow(x, y, flow, 3, 90, lambda a, c: at(lam, a, c) > peak * weak and not at(used, a, c) and not at(skip, a, c))
        if len(p) < shortest: continue
        e = np.pad(np.array(p), ((2, 2), (0, 0)), "edge"); q = np.stack([np.convolve(e[:, j], np.ones(5) / 5, "valid") for j in (0, 1)], 1)
        cv2.polylines(used, [np.round(q).astype(np.int32)], False, 255, 9); v = float(np.mean([at(tone, *t) for t in q])); q = q[::2]
        first.append((q, max(.12, v * .62))); second.append((q + sketch.rng.normal(0, .35, q.shape), max(.10, v * .5)))
    sketch.lay("outlines", 2, first, 6); sketch.lay("outlines", 1, second, 5)

def strands(sketch, tone, mask, count=760, flow=None, shine=70, longest=26, pale=.93):
    """Hair: long lines along the grain, each darker than the tone under it by its own amount, some 2 px wide, and
    last a few near-white ones for shine."""
    flow = flow or grain(tone); ys, xs = np.where(mask > 0); rng = sketch.rng; thin_, thick = [], []
    for _ in range(count):
        i = rng.integers(len(ys)); x, y = float(xs[i]), float(ys[i]); v = at(tone, x, y)
        if v > pale and rng.random() < .8: continue
        p = follow(x, y, flow, 5, int(rng.integers(8, longest)), lambda a, c: at(mask, a, c) > 0)
        if len(p) < 6: continue
        (thin_ if rng.random() < .8 else thick).append((p[::2], float(np.clip(v * rng.uniform(.45, .95) - .04, .08, .8))))
    n = max(0, len(thick) - shine) if len(thick) > shine else len(thick)
    sketch.lay("hair", 1, thin_, 9); sketch.lay("hair", 2, [(p, min(.9, v + .08)) for p, v in thick[:n]], 5); sketch.lay("hair light", 1, [(p, .93) for p, _ in thick[n:]], 1)

def growth(w, h, hints, reach=30, wander=.1, seed=4):
    """A direction field from a few arrows you place by hand: hints = [(x, y, dx, dy), ...], each saying which way hair
    grows there. Every pixel follows its nearest arrows. wander (radians) lets locks drift apart."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32); a, b = np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
    for hx, hy, dx, dy in hints:
        k = 1 / (((x - hx) ** 2 + (y - hy) ** 2) / reach ** 2 + 1) ** 2; n = np.hypot(dx, dy); a += k * dx / n; b += k * dy / n
    drift = cv2.GaussianBlur(np.random.default_rng(seed).standard_normal((h, w)).astype(np.float32), (0, 0), 20)
    t = np.arctan2(b, a) + wander * drift / drift.std(); return np.cos(t), np.sin(t)

def fur(sketch, name, width, where, flow, gap, length, value, pencils=6, dark_last=True, points=5, bend=.2):
    """Short hairs that grow one way from a root, unlike strands(), which are long lines centred on a point. where: the
    chance of a hair, 0..1, per pixel; about one root every `gap` px; length: px, a number or an array; value(x, y): the
    grey of the hair rooted there. For a coat: darker hairs first, then paler ones with dark_last=False."""
    rng, w, h = sketch.rng, sketch.w, sketch.h; gx, gy = np.meshgrid(np.arange(gap / 2, w, gap), np.arange(gap / 2, h, gap)); st = []
    for x, y in zip((gx + rng.uniform(-.6, .6, gx.shape) * gap).ravel(), (gy + rng.uniform(-.6, .6, gy.shape) * gap).ravel()):
        if not (1 <= x < w - 1 and 1 <= y < h - 1) or rng.random() > at(where, x, y): continue
        l = (length if np.isscalar(length) else at(length, x, y)) * rng.uniform(.7, 1.25) / (points - 1); b = rng.normal(0, bend); p = [(x, y)]
        for k in range(1, points):
            t = np.arctan2(at(flow[1], *p[-1]), at(flow[0], *p[-1])) + b * k / points
            p.append((float(np.clip(p[-1][0] + l * np.cos(t), 0, w - 1)), float(np.clip(p[-1][1] + l * np.sin(t), 0, h - 1))))
        st.append((p, float(np.clip(value(x, y), .04, 1))))
    sketch.lay(name, width, st, pencils, dark_last)

def ribbon(w, h, points, widths, n=70):
    """A mask of one tapering band along a spline: a tiger's stripe, a lip, a ribbon. widths are px, spread evenly
    along it. Fill it with fill(), or use it as `where` for fur()."""
    q = spline(points, n); d = np.gradient(q, axis=0); d /= np.hypot(*d.T)[:, None] + 1e-6; side = np.stack([-d[:, 1], d[:, 0]], 1)
    r = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(widths)), widths)[:, None] / 2; return region(w, h, np.round(np.vstack([q + side * r, (q - side * r)[::-1]])))

def bezier(a, b, c, n=8):
    t = np.linspace(0, 1, n)[:, None]; a, b, c = map(np.array, (a, b, c)); return (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c

def curve(points):
    """y as a smooth function of x through the points, left to right: eyelids, horizons, brows."""
    p = np.array(points, float); return CubicSpline(p[:, 0], p[:, 1], bc_type="natural")

def along(f, x0, x1, n=26):
    x = np.linspace(x0, x1, n); return np.stack([x, f(x)], 1)

def spline(points, n=40):
    """A smooth line through points in any direction: fingers, nails, petals, jaws."""
    p = np.array(points, float); t = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; q = np.linspace(0, t[-1], n)
    return np.stack([CubicSpline(t, p[:, j])(q) for j in (0, 1)], 1)

def ring(cx, cy, rx, ry=None, a0=0, a1=2 * np.pi, n=90):
    t = np.linspace(a0, a1, n); return np.stack([cx + rx * np.cos(t), cy + (ry or rx) * np.sin(t)], 1)

def there_and_back(lines):
    """Many hairs as one stroke: up each hair, back down the same way, on to the next root. The way back hides
    under the way out, so only the short hops between roots show: use it where those fall on something dark."""
    return np.vstack([h for p in lines for h in (p, p[::-1])])

def tufts(sketch, mask, tone, angle, count=1150, length=(13, 25), bend=.3, pale=.80, shortest=.06):
    """Brows, fur, grass: short curved hairs scattered in a mask. angle(x, y) gives the direction in radians (y down).
    For dark hair on lighter ground: greys stop at .6. Pale or longer coats are fur().
    Five neighbours at a time become one there-and-back stroke, a ninth are gone over again at 2 px."""
    rng = sketch.rng; ys, xs = np.where(mask > 0); st = []
    for _ in range(count):
        i = rng.integers(len(ys)); x, y = float(xs[i]), float(ys[i]); v = at(tone, x, y)
        if v > pale: continue
        a, l = angle(x, y) + rng.normal(0, .10), rng.uniform(*length); k = np.sign(bend) * rng.uniform(.05, abs(bend))
        st.append((bezier((x - l * .4 * np.cos(a), y - l * .4 * np.sin(a)), (x + l * .1 * np.cos(a), y + l * .1 * np.sin(a)), (x + l * .6 * np.cos(a + k), y + l * .6 * np.sin(a + k)), 5), float(np.clip(v * rng.uniform(.35, .85), shortest, .6))))
    st.sort(key=lambda s: (s[0][0][0] // 14, s[0][0][1])); out = []
    for i in range(0, len(st), 5):
        g = st[i:i + 5]
        if len(g) < 5 or max(np.hypot(*(g[j + 1][0][0] - g[j][0][0])) for j in range(4)) > 22: out += g[::2]; continue
        out.append((there_and_back([s[0] for s in g]), float(np.mean([s[1] for s in g]))))
    sketch.lay("tufts", 1, out, 6); sketch.lay("tufts", 2, st[::9], 3)

def lashes(sketch, lid, x0, x1, outward, count=74, lengths=(13, 25, 34, 36), leans=(-.35, .05, .45, 1.0), grey=.07, down=False, sweep=1.0):
    """Lashes on a lid curve from x0 to x1. outward: -1 if the outer corner is on the left, +1 on the right. Lengths
    (px) and leans (radians from upright) are given from inner corner to outer. They gather in threes, like real ones."""
    rng, out = sketch.rng, []; up = 1 if down else -1
    for i in range(count):
        x = float(np.clip(x0 + (x1 - x0) * (i + rng.uniform(-.3, .3)) / (count - 1), x0, x1)); t = (x - x0) / (x1 - x0); o = 1 - t if outward < 0 else t; g = i // 3
        lean = np.interp(o, (0, .3, .6, 1), leans) + (i % 3 - 1) * .10 + .10 * np.sin(g * 2.2); l = np.interp(o, (0, .3, .7, 1), lengths) * (.8 + .2 * np.sin(g * 1.7)) * rng.uniform(.88, 1.05); y = float(lid(x))
        out.append(bezier((x, y), (x + outward * l * (.5 * np.sin(lean) + .16) * sweep, y + up * l * .16), (x + outward * l * np.sin(lean * .8), y + up * l * np.cos(lean * .8)), 8))
    if down:
        sketch.lay("lower lashes", 1, [(p, grey) for p in out], 1); return
    for w, e in ((2, 5), (1, 8)):                             # roots thick, whole lash thin: it tapers
        sketch.lay("lashes", w, [(there_and_back([p[:e] for p in out[i:i + 12]]), grey) for i in range(0, count, 12)], 1)

def iris(sketch, cx, cy, r, upper=None, lower=None, pupil=.34, fibres=230, light=120, rim=.12, dark=(.26, .40), glint=True):
    """An iris in the order that worked: dark fibres at the rim and mid ones inside, the rim, the pupil, pale fibres
    brightest at the bottom, the lid's shadow across the top, and the white reflection last. upper, lower: lid curves."""
    rng = sketch.rng; hi = lambda q, m: upper is not None and (q[:, 1] < upper(q[:, 0]) + m).any(); lo = lambda q, m: lower is not None and (q[:, 1] > lower(q[:, 0]) - m).any()
    ray = lambda t, a, b, n=4: np.stack([cx + r * np.linspace(a, b, n) * np.cos(t), cy + r * np.linspace(a, b, n) * np.sin(t)], 1); st = []
    for i in range(fibres):
        t = rng.uniform(0, 2 * np.pi); a, b = (rng.uniform(pupil + .06, pupil + .16), rng.uniform(.62, .86)) if i % 2 else (rng.uniform(.62, .74), 1.0); q = ray(t, a, b)
        if hi(q, 2) or lo(q, 1): continue
        st.append((q, float(np.clip(dark[i % 2] + rng.normal(0, .09) + .16 * np.sin(t) * (i % 2), .1, .72))))
    sketch.lay("iris", 1, st, 7); arcs = []
    for d in (0, -1.4):
        q = ring(cx, cy, r + d); k = np.ones(len(q), bool)
        if upper is not None: k &= q[:, 1] > upper(q[:, 0]) + 1
        if lower is not None: k &= q[:, 1] < lower(q[:, 0])
        arcs += [(q[s], rim) for s in np.split(np.arange(len(q)), np.where(np.diff(k.astype(int)))[0] + 1) if k[s[0]] and len(s) > 3]
    sketch.lay("iris rim", 2, arcs, 1); pr = r * pupil
    sketch.lay("pupil", 4, [(ring(cx, cy, q, n=26, a1=6.6), .04) for q in np.arange(2, max(3, pr - 1), 3)], 1); st = []
    for i in range(light):
        t = rng.uniform(0, 2 * np.pi); a = rng.uniform(pupil + .08, pupil + .26); q = ray(t, a, a + rng.uniform(.15, .32), 3)
        if hi(q, 12) or lo(q, 3) or ((abs(q[:, 0] - cx) < .2 * r).any() and (q[:, 1] < cy - .25 * r).any()): continue
        st.append((q, float(np.clip(.60 + .24 * np.sin(t) + rng.normal(0, .07), .4, .95))))
    sketch.lay("iris light", 1, st, 5)
    if upper is not None:
        x = np.linspace(cx - r * .86, cx + r * .86, 30); sh = []
        for k in range(5, 15, 2):
            q = np.stack([x, upper(x) + k], 1); q = q[np.hypot(q[:, 0] - cx, q[:, 1] - cy) < r * .97]
            if len(q) > 3: sh.append((q, .10 + .012 * k))
        sketch.lay("lid shadow", 2, sh, 2)
    if glint:
        s = r / 47; sketch.lay("glint", max(2, round(6 * s)), [(np.array([(cx + 1 * s, cy - 18 * s), (cx + 9 * s, cy - 16 * s)]), 1.)], 1); sketch.lay("glint", max(1, round(3 * s)), [(np.array([(cx - 13 * s, cy + 17 * s), (cx - 11 * s, cy + 18 * s)]), 1.)], 1)


# ---------------------------------------------------------------- the reference, enlarged
def enlarge(path, crop=None, width=1280):
    im = cv2.imread(path)
    if crop: x0, y0, x1, y1 = crop; im = im[y0:y1, x0:x1]
    return cv2.resize(im, (width, int(width * im.shape[0] / im.shape[1])), interpolation=cv2.INTER_LANCZOS4)

def grid(im, every=80):
    g = im.copy(); h, w = g.shape[:2]
    for v, n, line, text in ((range(0, w, every), w, lambda q: ((q, 0), (q, h)), lambda q: (q + 2, 10)), (range(0, h, every), h, lambda q: ((0, q), (w, q)), lambda q: (2, q + 12))):
        for q in v: cv2.line(g, *line(q), (0, 0, 255) if q % (every * 5) == 0 else (200, 160, 120), 1); cv2.putText(g, str(q), text(q), 0, .35, (0, 0, 255), 1)
    return g

if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("do", choices=("grid",)); a.add_argument("ref"); a.add_argument("out"); a.add_argument("--crop"); a.add_argument("--width", type=int, default=1280); o = a.parse_args()
    im = enlarge(o.ref, tuple(map(int, o.crop.split(","))) if o.crop else None, o.width); cv2.imwrite(o.out + "/ref.png", im); cv2.imwrite(o.out + "/grid.png", grid(im)); print("ref.png and grid.png", im.shape[1], "x", im.shape[0])
~~~

## examples/eyes/1_drawing.py

<!-- file: examples/eyes/1_drawing.py -->
~~~python
"""The pencil drawing as strokes: soft shading from the reference, then crisp lines drawn over it."""
import sys,json,numpy as np,cv2
from scipy.interpolate import CubicSpline
from scipy.ndimage import map_coordinates
D=sys.argv[1]; ref=cv2.cvtColor(cv2.imread(D+'/ref.png'),cv2.COLOR_BGR2GRAY).astype(np.float32); H,W=ref.shape
paper=cv2.GaussianBlur(cv2.morphologyEx(cv2.resize(ref,(W//4,H//4)),cv2.MORPH_CLOSE,np.ones((61,61))),(0,0),30); paper=cv2.resize(paper,(W,H))
tone=np.clip(ref/paper*1.02,0,1); tone=1-np.clip((1-tone)-.035,0,1)*1.22; tone=np.clip(tone,.05,1)
tone=cv2.bilateralFilter(tone.astype(np.float32),9,.10,4); cv2.imwrite(D+'/tone.png',tone*255)
rng=np.random.default_rng(5); out=[]; cv=np.full((H,W),255,np.uint8)
def draw(im,p,w,c): cv2.polylines(im,[np.round(np.array(p)*16).astype(np.int32)],False,int(c),w,cv2.LINE_AA,4)
def lay(name,w,st,n=10,light=True):
    """st: (points, grey 0..1). Greys are gathered into n pencils, the palest first."""
    if not st: return
    g=np.array([s[1] for s in st]); q=np.unique(np.quantile(g,np.linspace(0,1,n*2+1)[1::2])); d={}
    for p,v in st: d.setdefault(int(round(float(q[np.argmin(abs(q-v))])*255)),[]).append(p)
    for c in sorted(d,reverse=light):
        for p in d[c]: draw(cv,p,w,c)
        out.append(dict(layer=name,size=w,color='%02x%02x%02x'%(c,c,min(255,c+2)),strokes=[[[round(float(x),1),round(float(y),1)] for x,y in p] for p in d[c]]))
def field(im,s1,s2):
    b=cv2.GaussianBlur(im,(0,0),s1); gx,gy=cv2.Sobel(b,cv2.CV_32F,1,0),cv2.Sobel(b,cv2.CV_32F,0,1); g=lambda a:cv2.GaussianBlur(a,(0,0),s2)
    a,b,c=g(gx*gx),g(gx*gy),g(gy*gy); th=.5*np.arctan2(2*b,a-c)+np.pi/2; coh=np.hypot(a-c,2*b)/(a+c+1e-6); return np.cos(th),np.sin(th),coh
at=lambda a,x,y:a[min(H-1,max(0,int(y))),min(W-1,max(0,int(x)))]
def follow(x,y,F,step,n,ok,both=True):
    def go(sg):
        p=[]; px,py=x,y; dx,dy=sg*at(F[0],x,y),sg*at(F[1],x,y)
        for _ in range(n):
            a,b=at(F[0],px,py),at(F[1],px,py)
            if a*dx+b*dy<0:a,b=-a,-b
            if a*dx+b*dy<.6: break
            dx,dy=.5*dx+.5*a,.5*dy+.5*b; m=np.hypot(dx,dy); dx/=m;dy/=m; px+=dx*step;py+=dy*step
            if not(1<=px<W-1 and 1<=py<H-1) or not ok(px,py): break
            p.append((px,py))
        return p
    return (go(-1)[::-1] if both else [])+[(x,y)]+go(1)
poly=lambda *ps:[np.array(p,np.int32) for p in ps]
hair=np.zeros((H,W),np.uint8)
cv2.fillPoly(hair,poly([(88,24),(290,24),(262,70),(215,170),(196,260),(192,400),(214,535),(196,535),(165,430),(130,300),(112,235),(98,150)],
 [(400,24),(548,24),(500,100),(420,170),(350,215),(300,300),(205,345),(240,318),(320,250),(200,245),(200,232),(330,185),(390,120)],
 [(930,24),(1030,24),(1048,140),(1042,330),(1012,460),(972,550),(1000,470),(1018,340),(1005,200),(970,90)],
 [(1040,24),(1226,24),(1218,160),(1200,290),(1185,340),(1192,400),(1140,545),(1122,555),(1130,420),(1150,310),(1120,150),(1060,60)]),255)
EYE=[(412,351,47,383,384),(891,350,45,890,320)]
box=np.zeros((H,W),np.uint8); cv2.ellipse(box,(392,352),(168,72),0,0,360,255,-1); cv2.ellipse(box,(898,348),(160,68),0,0,360,255,-1)
brow=np.zeros((H,W),np.uint8); cv2.fillPoly(brow,poly([(205,290),(215,255),(260,228),(330,222),(400,228),(480,248),(566,262),(566,312),(500,302),(420,282),(340,246),(250,246)],[(718,302),(716,262),(800,236),(900,208),(1000,198),(1004,220),(920,240),(830,272),(760,300)],[(1050,212),(1072,222),(1100,278),(1086,262)]),255)
# 1. shading: from pale to dark, each tone filled with long zigzags at a pencil's slant, then its edge
def fill(mask,w,ang,gap):
    M=cv2.getRotationMatrix2D((W/2,H/2),ang,1); r=int(np.hypot(W,H))+8; M[:,2]+=(r/2-W/2,r/2-H/2); m=cv2.warpAffine(mask,M,(r,r),flags=cv2.INTER_NEAREST); I=cv2.invertAffineTransform(M); live=[]; done=[]
    for k,y in enumerate(np.arange(1,r-1,gap)):
        row=np.concatenate([[0],(m[int(y)]>0).astype(np.int8),[0]]); d=np.diff(row); runs=list(zip(np.where(d==1)[0],np.where(d==-1)[0]-1)); new=[]
        for q,(x0,x1) in live:
            c=[i for i,(u,v) in enumerate(runs) if u<=x1 and v>=x0]
            j=next((i for i in c if (lambda t: len(t) and (m[np.linspace(q[-1][1],y,len(t)).astype(int),t]>0).mean()>.9)(np.linspace(q[-1][0],(runs[i][0] if q[-1][2] else runs[i][1]),12).astype(int))),None)
            if j is None: done.append(q); continue
            u,v=runs.pop(j); q+=[(u,y,0),(v,y,1)] if q[-1][2]==0 else [(v,y,1),(u,y,0)]; new.append((q,(u,v)))
        live=new+[([(u,y,0),(v,y,1)],(u,v)) for u,v in runs]
    done+=[q for q,_ in live]; out_=[]
    for q in done:
        t=np.array([(x,y) for x,y,_ in q],float); out_.append(t@I[:,:2].T+I[:,2])
    return out_
tone[612:,760:]=1; R=cv2.GaussianBlur(tone,(0,0),2.2); T=[.972,.945,.915,.88,.84,.80,.75,.69,.62,.54,.45,.35,.25]
for k,t in enumerate(T):
    w=[9,9,8,7,6,6,5,5,4,4,3,3,3][k]; m=(R<t).astype(np.uint8)*255; m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); n_,lb,stt,_=cv2.connectedComponentsWithStats(m)
    for i in range(1,n_):
        if stt[i,4]<(260 if k<3 else 110 if k<7 else 60): m[lb==i]=0
    core=cv2.erode(m,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(w,w))); st=[(q,0.) for q in fill(core,w,-58+(k%2)*9,w*.86)]
    for q in cv2.findContours(core,cv2.RETR_LIST,cv2.CHAIN_APPROX_NONE)[0]:
        q=q[:,0].astype(float); st.append((np.vstack([q[::2],q[:1]]),0.))
    v=(t+(T[k+1] if k+1<len(T) else .16))/2; lay('shade %d'%k,w,[(q,v) for q,_ in st if len(q)>1],1); print('shade',k,w,len(st),flush=True)
# 2. outlines: follow the dark ridges of the fingers, the ears and the ledge
b=cv2.GaussianBlur(tone,(0,0),2.4); xx,yy,xy=[cv2.Sobel(b,cv2.CV_32F,*k,ksize=5) for k in ((2,0),(0,2),(1,1))]
tmp=np.sqrt(((xx-yy)/2)**2+xy**2); lam=(xx+yy)/2+tmp; th=.5*np.arctan2(2*xy,xx-yy); R=(-np.sin(th),np.cos(th)); nx,ny=np.cos(th),np.sin(th)
yy0,xx0=np.mgrid[0:H,0:W].astype(np.float32); s1,s2=[cv2.remap(lam,xx0+k*nx.astype(np.float32),yy0+k*ny.astype(np.float32),cv2.INTER_LINEAR) for k in (1.5,-1.5)]
top=(lam>=s1)&(lam>=s2)&(lam>lam.max()*.07)&(hair==0)&(box==0)&(brow==0); used=np.zeros((H,W),np.uint8); L1,L2=[],[]
ys,xs=np.where(top)
for i in np.argsort(-lam[ys,xs]):
    x,y=float(xs[i]),float(ys[i])
    if used[int(y),int(x)]: continue
    p=follow(x,y,R,3,90,lambda a,c:at(lam,a,c)>lam.max()*.045 and not at(used,a,c) and not at(hair,a,c) and not at(box,a,c))
    if len(p)<9 or max(t[1] for t in p)<60: continue
    q=np.array(p); k=np.ones(5)/5; e=np.pad(q,((2,2),(0,0)),'edge'); q=np.stack([np.convolve(e[:,j],k,'valid') for j in (0,1)],1)
    cv2.polylines(used,[np.round(q).astype(np.int32)],False,255,9); v=float(np.mean([at(tone,*t) for t in q])); L1.append((q[::2] if len(q)>9 else q,max(.12,v*.62))); L2.append((q[::2]+rng.normal(0,.35,(len(q[::2]),2)) if len(q)>9 else q,max(.10,v*.5)))
lay('outlines',2,L1,6); lay('outlines',1,L2,5)
# 3. hair and brows: long strands along the grain
F=field(tone,1.2,5); st,st2=[],[]
for _ in range(760):
    i=rng.integers(len(HY:=np.where(hair)[0])) if _==0 else rng.integers(len(HY)); HX=np.where(hair)[1] if _==0 else HX; x,y=float(HX[i]),float(HY[i]); v=at(tone,x,y)
    if v>.93 and rng.random()<.8: continue
    p=follow(x,y,F,5,int(rng.integers(8,26)),lambda a,c:at(hair,a,c)>0)
    if len(p)<6: continue
    (st if rng.random()<.8 else st2).append((p[::2],float(np.clip(v*rng.uniform(.45,.95)-.04,.08,.8))))
lay('hair',1,st,9); lay('hair',2,[(p,min(.9,v+.08)) for p,v in st2[:110]],5)
shine=[(p,.93) for p,v in st2[110:180]]; lay('hair light',1,shine,1)
cub=lambda p:CubicSpline(np.array(p,float)[:,0],np.array(p,float)[:,1],bc_type='natural')
def bez(a,b,c,n=8): t=np.linspace(0,1,n)[:,None]; a,b,c=map(np.array,(a,b,c)); return (1-t)**2*a+2*t*(1-t)*b+t*t*c
BY,BX=np.where(brow); st=[]
for _ in range(1150):
    i=rng.integers(len(BY)); x,y=float(BX[i]),float(BY[i]); v=at(tone,x,y)
    if v>.80: continue
    L=x<640; a={True:np.interp(x,[205,250,330,450,560],[2.2,2.75,3.05,3.45,4.05]),False:np.interp(x,[718,800,900,1000,1050,1100],[-.95,-.50,-.28,-.12,.75,1.1])}[L]+rng.normal(0,.10); l=rng.uniform(13,25); k=(-1 if L else 1)*rng.uniform(.05,.3)
    st.append((bez((x-l*.4*np.cos(a),y-l*.4*np.sin(a)),(x+l*.1*np.cos(a),y+l*.1*np.sin(a)),(x+l*.6*np.cos(a+k),y+l*.6*np.sin(a+k)),5),float(np.clip(v*rng.uniform(.35,.85),.06,.6))))
st.sort(key=lambda s:(s[0][0][0]//14,s[0][0][1])); ch=[]
for i in range(0,len(st)-5,5):
    g=st[i:i+5]
    if max(np.hypot(*(g[j+1][0][0]-g[j][0][0])) for j in range(4))>22: ch+=[(s[0],s[1]) for s in g[::2]]; continue
    ch.append((np.vstack([h for s in g for h in (s[0],s[0][::-1])]),float(np.mean([s[1] for s in g]))))
lay('brows',1,ch,6); lay('brows',2,[s for s in st[::9]],3)
# 4. the eyes, line by line
UL=cub([(238,338),(262,352),(290,343),(330,322),(375,308),(420,308),(460,322),(495,348),(528,386)]); LL=cub([(285,350),(310,374),(350,391),(400,399),(450,396),(490,390),(528,388)])
UR=cub([(768,384),(790,358),(820,332),(860,312),(900,307),(945,316),(985,334),(1018,345)]); LR=cub([(768,386),(800,391),(850,396),(900,395),(945,384),(980,364),(1005,346)])
def along(f,a,b,n=26): x=np.linspace(a,b,n); return np.stack([x,f(x)],1)
for (cx,cy,r,_,_),up,lo in zip(EYE,(UL,UR),(LL,LR)):
    I=[]; 
    for i in range(230):                                                  # fibres of the iris, darkest at the rim
        t=rng.uniform(0,2*np.pi); a,b_=(rng.uniform(.40,.5),rng.uniform(.62,.86)) if i%2 else (rng.uniform(.62,.74),1.0); q=np.array([(cx+r*k*np.cos(t+w_),cy+r*k*np.sin(t+w_)) for k,w_ in zip(np.linspace(a,b_,4),np.linspace(0,rng.uniform(-.05,.05),4))])
        if (q[:,1]<up(q[:,0])+2).any() or (q[:,1]>lo(q[:,0])-1).any(): continue
        I.append((q,float(np.clip((.26 if i%2==0 else .40)+rng.normal(0,.09)+.16*np.sin(t)*(i%2),.1,.72))))
    I.sort(key=lambda s:np.arctan2(s[0][0][1]-cy,s[0][0][0]-cx)); ev=[[q for q in I if (np.hypot(*(q[0][0]-(cx,cy)))<r*.55)==z] for z in (True,False)]
    I=[(np.vstack([h for s in z[i:i+4] for h in (s[0],s[0][::-1])]) if max([abs(z[i+j+1][0][0]-z[i+j][0][0]).max() for j in range(len(z[i:i+4])-1)]+[0])<9 else z[i][0],z[i][1]) for z in ev for i in range(0,len(z),4)]
    lay('iris',1,I,7)
    ring=[np.array([(cx+(r+d)*np.cos(t),cy+(r+d)*np.sin(t)) for t in np.linspace(0,2*np.pi,90)]) for d in (0,-1.4)]
    arcs=[]
    for q in ring:
        k=(q[:,1]>up(q[:,0])+1)&(q[:,1]<lo(q[:,0])); 
        for run in np.split(np.arange(90),np.where(np.diff(k.astype(int)))[0]+1):
            if k[run[0]] and len(run)>3: arcs.append((q[run],.12))
    lay('iris rim',2,arcs,1)
    lay('pupil',4,[(np.array([(cx+3+q*np.cos(t),cy-2+q*np.sin(t)) for t in np.linspace(0,6.6,26)]),.04) for q in (2,5,8,11,14)],1)
    sx=cx+(6 if cx<640 else 3); lay('the light',4,[(np.array([(sx-5,cy-21+k),(sx+5,cy-21+k)]),1.) for k in (0,3,6)],1)
    lay('the light',2,[(np.array([(cx-15,cy+20),(cx-9,cy+24),(cx-2,cy+26)]),.86)],1)
    a,b_=(242,527) if cx<640 else (769,1015); lay('lids',3,[(along(up,a,b_)+(0,k),.07) for k in (0,2)],1); lay('lids',2,[(along(up,a+12,b_-10)+(0,-3),.10),(along(up,a+16,b_-18)+(0,4),.16)],2)
    a,b_=(290,526) if cx<640 else (770,1002); lay('lids',1,[(along(lo,a,b_)+(0,k),.35) for k in (0,1)],1); lay('lids',2,[(along(lo,a+18,b_-18)+(0,7),.93)],1)
    U,Lw=[],[]; a,b_=(244,505) if cx<640 else (790,1014); n=74
    for i in range(n):
        x=a+(b_-a)*(i+rng.uniform(-.3,.3))/(n-1); x=float(np.clip(x,a,b_)); t=(x-a)/(b_-a); o=1-t if cx<640 else t; sg=-1 if cx<640 else 1; y=float(up(x)); g=i//3; k=(i%3-1)*.10
        lean=np.interp(o,[0,.3,.6,1],[-.35,.05,.45,1.0])+k+.10*np.sin(g*2.2); l=np.interp(o,[0,.3,.7,1],[13,25,34,36])*(.8+.2*np.sin(g*1.7))*rng.uniform(.88,1.05)
        U.append((bez((x,y),(x+sg*l*(.5*np.sin(lean)+.16),y-l*.16),(x+sg*l*np.sin(lean*.8),y-l*np.cos(lean*.8)),8),.07))
    a,b_=(300,496) if cx<640 else (812,992); n=46
    for i in range(n):
        x=a+(b_-a)*i/(n-1)+rng.uniform(-1.5,1.5); t=(x-a)/(b_-a); o=1-t if cx<640 else t; sg=-1 if cx<640 else 1; x=float(np.clip(x,a,b_)); y=float(lo(x))+5; l=rng.uniform(7,15)*(.75+.5*o); lean=-.15+.85*o+.2*np.sin(i*2.1)
        Lw.append((bez((x,y),(x+sg*l*.3*np.sin(lean),y+l*.6),(x+sg*l*np.sin(lean),y+l*np.cos(lean)),5),.2))
    [lay('lashes',w_,[(np.vstack([h for p,_ in U[i:i+12] for h in (p[:e],p[:e][::-1])]),.07) for i in range(0,len(U),12)],1) for w_,e in ((2,5),(1,8))]; lay('lower lashes',1,Lw,1)
lay('ledge',3,[(np.array([(0,21),(640,22),(1279,23)]),.2)],1); lay('ledge',2,[(np.array([(0,602),(100,601)]),.2),(np.array([(738,596),(1279,597)]),.2)],1)
cv2.imwrite(D+'/psim2.png',cv); json.dump(out,open(D+'/pplan2.json','w')); n=sum(len(g['strokes']) for g in out); print('groups',len(out),'strokes',n,'points',sum(len(p) for g in out for p in g['strokes']))
~~~

## examples/eyes/2_finish.py

<!-- file: examples/eyes/2_finish.py -->
~~~python
"""The pencil drawing as strokes: soft shading from the reference, then crisp lines drawn over it."""
import sys,json,numpy as np,cv2
from scipy.interpolate import CubicSpline
from scipy.ndimage import map_coordinates
D=sys.argv[1]; ref=cv2.cvtColor(cv2.imread(D+'/ref.png'),cv2.COLOR_BGR2GRAY).astype(np.float32); H,W=ref.shape
paper=cv2.GaussianBlur(cv2.morphologyEx(cv2.resize(ref,(W//4,H//4)),cv2.MORPH_CLOSE,np.ones((61,61))),(0,0),30); paper=cv2.resize(paper,(W,H))
tone=np.clip(ref/paper*1.02,0,1); tone=1-np.clip((1-tone)-.035,0,1)*1.22; tone=np.clip(tone,.05,1)
tone=cv2.bilateralFilter(tone.astype(np.float32),9,.10,4); cv2.imwrite(D+'/tone.png',tone*255)
rng=np.random.default_rng(5); out=[]; cv=np.full((H,W),255,np.uint8)
def draw(im,p,w,c): cv2.polylines(im,[np.round(np.array(p)*16).astype(np.int32)],False,int(c),w,cv2.LINE_AA,4)
def lay(name,w,st,n=10,light=True):
    """st: (points, grey 0..1). Greys are gathered into n pencils, the palest first."""
    if not st: return
    g=np.array([s[1] for s in st]); q=np.unique(np.quantile(g,np.linspace(0,1,n*2+1)[1::2])); d={}
    for p,v in st: d.setdefault(int(round(float(q[np.argmin(abs(q-v))])*255)),[]).append(p)
    for c in sorted(d,reverse=light):
        for p in d[c]: draw(cv,p,w,c)
        out.append(dict(layer=name,size=w,color='%02x%02x%02x'%(c,c,min(255,c+2)),strokes=[[[round(float(x),1),round(float(y),1)] for x,y in p] for p in d[c]]))
def field(im,s1,s2):
    b=cv2.GaussianBlur(im,(0,0),s1); gx,gy=cv2.Sobel(b,cv2.CV_32F,1,0),cv2.Sobel(b,cv2.CV_32F,0,1); g=lambda a:cv2.GaussianBlur(a,(0,0),s2)
    a,b,c=g(gx*gx),g(gx*gy),g(gy*gy); th=.5*np.arctan2(2*b,a-c)+np.pi/2; coh=np.hypot(a-c,2*b)/(a+c+1e-6); return np.cos(th),np.sin(th),coh
at=lambda a,x,y:a[min(H-1,max(0,int(y))),min(W-1,max(0,int(x)))]
def follow(x,y,F,step,n,ok,both=True):
    def go(sg):
        p=[]; px,py=x,y; dx,dy=sg*at(F[0],x,y),sg*at(F[1],x,y)
        for _ in range(n):
            a,b=at(F[0],px,py),at(F[1],px,py)
            if a*dx+b*dy<0:a,b=-a,-b
            if a*dx+b*dy<.6: break
            dx,dy=.5*dx+.5*a,.5*dy+.5*b; m=np.hypot(dx,dy); dx/=m;dy/=m; px+=dx*step;py+=dy*step
            if not(1<=px<W-1 and 1<=py<H-1) or not ok(px,py): break
            p.append((px,py))
        return p
    return (go(-1)[::-1] if both else [])+[(x,y)]+go(1)
poly=lambda *ps:[np.array(p,np.int32) for p in ps]
hair=np.zeros((H,W),np.uint8)
cv2.fillPoly(hair,poly([(88,24),(290,24),(262,70),(215,170),(196,260),(192,400),(214,535),(196,535),(165,430),(130,300),(112,235),(98,150)],
 [(400,24),(548,24),(500,100),(420,170),(350,215),(300,300),(205,345),(240,318),(320,250),(200,245),(200,232),(330,185),(390,120)],
 [(930,24),(1030,24),(1048,140),(1042,330),(1012,460),(972,550),(1000,470),(1018,340),(1005,200),(970,90)],
 [(1040,24),(1226,24),(1218,160),(1200,290),(1185,340),(1192,400),(1140,545),(1122,555),(1130,420),(1150,310),(1120,150),(1060,60)]),255)
EYE=[(412,351,47,383,384),(891,350,45,890,320)]
box=np.zeros((H,W),np.uint8); cv2.ellipse(box,(392,352),(168,72),0,0,360,255,-1); cv2.ellipse(box,(898,348),(160,68),0,0,360,255,-1)
brow=np.zeros((H,W),np.uint8); cv2.fillPoly(brow,poly([(205,290),(215,255),(260,228),(330,222),(400,228),(480,248),(566,262),(566,312),(500,302),(420,282),(340,246),(250,246)],[(718,302),(716,262),(800,236),(900,208),(1000,198),(1004,220),(920,240),(830,272),(760,300)],[(1050,212),(1072,222),(1100,278),(1086,262)]),255)
cub=lambda p:CubicSpline(np.array(p,float)[:,0],np.array(p,float)[:,1],bc_type='natural')
def bez(a,b,c,n=8): t=np.linspace(0,1,n)[:,None]; a,b,c=map(np.array,(a,b,c)); return (1-t)**2*a+2*t*(1-t)*b+t*t*c
UL=cub([(238,338),(262,352),(290,343),(330,322),(375,308),(420,308),(460,322),(495,348),(528,386)]); LL=cub([(285,350),(310,374),(350,391),(400,399),(450,396),(490,390),(528,388)])
UR=cub([(768,384),(790,358),(820,332),(860,312),(900,307),(945,316),(985,334),(1018,345)]); LR=cub([(768,386),(800,391),(850,396),(900,395),(945,384),(980,364),(1005,346)])

cv=cv2.imread(D+'/psim2.png',0); now=cv.copy().astype(np.float32)/255; S_=cv2.GaussianBlur(now,(0,0),5); R=cv2.GaussianBlur(tone,(0,0),4)
# light hatching over the skin, one slant, so the tones melt together
keep=(hair==0)&(box==0)&(brow==0); keep[:34]=0; keep=cv2.erode(keep.astype(np.uint8),np.ones((9,9)))>0; st=[]
for _ in range(5200):
    x,y=rng.uniform(4,W-4),rng.uniform(34,H-6)
    if not at(keep,x,y): continue
    v=float(at(R,x,y))
    if not .50<v<.955: continue
    a=-1.02+rng.normal(0,.05); l=rng.uniform(9,20); p=[(x-l*np.cos(a)*k,y-l*np.sin(a)*k) for k in (-.5,0,.5)]
    if any(not at(keep,*q) or abs(at(R,*q)-v)>.07 for q in p): continue
    st.append((p,float(np.clip(v+rng.choice([-.05,-.035,-.02]),.3,.98))))
lay('hatching',1,st[:850],7)
# the fingers and nails: the broken outlines joined up
def spl(p,n=40):
    p=np.array(p,float); t=np.r_[0,np.cumsum(np.hypot(*np.diff(p,axis=0).T))]; q=np.linspace(0,t[-1],n); return np.stack([CubicSpline(t,p[:,j])(q) for j in (0,1)],1)
F=[[(108,590),(140,556),(172,540),(200,536),(240,541),(290,560),(322,574),(340,588),(336,606)],[(240,528),(262,512),(290,505),(318,511),(345,517),(368,505),(395,498),(440,510),(492,532)],
 [(492,532),(540,518),(585,513),(630,520),(690,536),(735,556),(752,572),(742,580)],[(492,532),(525,550),(552,578),(566,598)],
 [(336,606),(325,622),(332,616),(370,622),(410,646),(450,672),(486,679),(520,672),(536,666),(560,674),(590,679),(618,670),(631,655),(612,622),(590,600),(566,594)],[(470,604),(482,604),(508,630),(528,658),(520,666)]]
lay('finger outlines',2,[(spl(p),.24) for p in F],1)
# the eyes
for (cx,cy,r,_,_),up,lo in zip(EYE,(UL,UR),(LL,LR)):
    L=cx<640; sg=-1 if L else 1; I=[]
    for i in range(120):
        t=rng.uniform(0,2*np.pi); a=rng.uniform(.42,.6); b_=a+rng.uniform(.15,.32); q=np.array([(cx+r*k*np.cos(t),cy+r*k*np.sin(t)) for k in (a,(a+b_)/2,b_)]); low=np.sin(t)
        if (q[:,1]<up(q[:,0])+12).any() or (q[:,1]>lo(q[:,0])-3).any() or (abs(q[:,0]-cx-4)<9).any() and (q[:,1]<cy-12).any(): continue
        I.append((q,float(np.clip(.60+.24*low+rng.normal(0,.07),.4,.95))))
    lay('iris light',1,I,5)
    x=np.linspace(cx-r*.86,cx+r*.86,30); sh=[]
    for k in range(5,15,2): q=np.stack([x,up(x)+k],1); q=q[np.hypot(q[:,0]-cx,q[:,1]-cy)<r*.97]; sh.append((q,.10+.012*k))
    lay('lid shadow',2,[z for z in sh if len(z[0])>3],2)
    sx=cx+(6 if L else 3); lay('catchlight',6,[(np.array([(sx-5,cy-18),(sx+3,cy-16)]),1.)],1); lay('catchlight',3,[(np.array([(cx-13,cy+17),(cx-11,cy+18)]),1.)],1)
    a,b_=(242,505) if L else (790,1014); U=[]; n=44
    for i in range(n):
        x=float(np.clip(a+(b_-a)*(i+rng.uniform(-.3,.3))/(n-1),a,b_)); t=(x-a)/(b_-a); o=1-t if L else t; y=float(up(x))-1; lean=np.interp(o,[0,.3,.6,1],[-.30,.12,.55,1.02])+.16*np.sin(i*1.9); l=np.interp(o,[0,.25,.7,1],[15,32,46,44])*rng.uniform(.78,1.08)
        U.append((bez((x,y),(x+sg*l*(.45*np.sin(lean)+.20),y-l*.10),(x+sg*l*np.sin(lean*.85),y-l*np.cos(lean*.85)*.95),12),.06))
    lay('long lashes',2,[(p[:7],v) for p,v in U],1); lay('long lashes',1,U,1)
cv2.imwrite(D+'/touch.png',cv); json.dump(out,open(D+'/touch.json','w')); print('groups',len(out),'strokes',sum(len(g['strokes']) for g in out))
~~~

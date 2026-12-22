#!/usr/bin/env bash
pkill -f electron || true
pkill cheese || true
sleep 1

v4l2-ctl -d /dev/video0 \
  --set-fmt-video=width=640,height=480,pixelformat=MJPG \
  --set-parm=30 \
  --set-ctrl=auto_exposure=3 \
  --set-ctrl=exposure_dynamic_framerate=0 \
  --set-ctrl=brightness=0 \
  --set-ctrl=contrast=32 \
  --set-ctrl=gain=64 \
  --set-ctrl=gamma=206 \
  --set-ctrl=white_balance_automatic=1 \
  --set-ctrl=backlight_compensation=0 || true

v4l2-ctl -d /dev/video0 --get-fmt-video --get-parm || true

cd ~/pulsepilot-adaptive
npm start

#!/bin/sh
cd "C:/Users/munya/Desktop/TQP hyper/Wassup Doc"
for n in $(cat build/_review_todo.txt); do
  for attempt in 1 2 3; do
    out=$(npm run media:review:llm -- --name "$n" 2>&1)
    if echo "$out" | grep -q "429"; then
      echo "$n: rate limited (attempt $attempt), backing off"
      sleep 45
    else
      echo "$n: $(echo "$out" | tail -1 | cut -c1-140)"
      break
    fi
  done
  sleep 6
done
echo "REVIEW LOOP DONE"

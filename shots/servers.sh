#!/usr/bin/env bash
# Three Kafka 4 brokers, one Redis, and a container that is slow to stop. All
# data is made up.
set -euo pipefail
VOTERS=1@localhost:29091,2@localhost:29092,3@localhost:29093
for i in 1 2 3; do
  docker run -d --name kafka$i --network host \
    -e KAFKA_NODE_ID=$i -e KAFKA_PROCESS_ROLES=broker,controller -e CLUSTER_ID=MkU3OEVBNTcwNTJENDM2Qk \
    -e KAFKA_LISTENERS=PLAINTEXT://localhost:1909$i,CONTROLLER://localhost:2909$i \
    -e KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://localhost:1909$i \
    -e KAFKA_CONTROLLER_QUORUM_VOTERS=$VOTERS -e KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER \
    -e KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT \
    -e KAFKA_INTER_BROKER_LISTENER_NAME=PLAINTEXT -e KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0 \
    -e KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=2 -e KAFKA_HEAP_OPTS="-Xmx512m -Xms256m" \
    apache/kafka:4.0.0 >/dev/null
done
k() { docker exec -i kafka1 /opt/kafka/bin/"$1" --bootstrap-server localhost:19091 "${@:2}"; }
for _ in $(seq 60); do k kafka-topics.sh --list >/dev/null 2>&1 && break; sleep 2; done
k kafka-topics.sh --create --topic orders --partitions 6 --replication-factor 2
k kafka-topics.sh --create --topic audit-log --partitions 3 --replication-factor 1
k kafka-topics.sh --create --topic payments --partitions 1 --replication-factor 2
seq 1 600 | awk '{print "order-" $1 ":{\"orderId\":" 1000+$1 ",\"total\":" $1*3 "}"}' | k kafka-console-producer.sh --topic orders --property parse.key=true --property key.separator=:
seq 1 90 | awk '{print "user-" $1 ":login"}' | k kafka-console-producer.sh --topic audit-log --property parse.key=true --property key.separator=:
seq 1 1000 | awk '{print "{\"paymentId\":" 5000+$1 "}"}' | k kafka-console-producer.sh --topic payments
# Keep only the last ten payments, as retention would.
echo '{"partitions":[{"topic":"payments","partition":0,"offset":990}],"version":1}' > /tmp/trim.json
docker cp /tmp/trim.json kafka1:/tmp/trim.json
k kafka-delete-records.sh --offset-json-file /tmp/trim.json
for g in billing shipping search-index email reports fraud-check; do
  k kafka-console-consumer.sh --topic orders --group $g --from-beginning --max-messages $((RANDOM % 400 + 100)) >/dev/null &
done
wait
k kafka-consumer-groups.sh --list

docker run -d --name redis -p 6379:6379 redis:7-alpine >/dev/null
r() { docker exec -i redis redis-cli "$@"; }
for _ in $(seq 20); do r ping >/dev/null 2>&1 && break; sleep 1; done
seq 1 100000 | awk '{print "SET session:" $1 " x"}' | r --pipe >/dev/null
r SET invoice:2026-12 paid
r SET greeting "hello" EX 86400
r -n 1 SET user:1 An; r -n 1 SET user:2 Binh; r -n 1 SET greeting "hello" EX 86400
printf 'SELECT 1\r\nHSET "\\xac\\xed\\x00\\x05t\\x00\\x07session" owner An items 3\r\n' | r

docker run -d --name slow-worker redis:7-alpine sh -c 'trap "" TERM; while :; do sleep 1; done' >/dev/null
docker ps

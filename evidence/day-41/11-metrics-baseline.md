# AWS metric baseline (2026-12-22T08:00Z, last 30 min, 5-min periods)

| Service | Namespace | Metric | Statistic | Value |
|---|---|---|---|---|
| api | AWS/ECS | CPUUtilization (%) | Average | 2.680 |
| api | AWS/ECS | MemoryUtilization (%) | Average | 7.461 |
| api-worker | AWS/ECS | CPUUtilization (%) | Average | 7.604 |
| api-worker | AWS/ECS | MemoryUtilization (%) | Average | 14.482 |
| tracking-api | AWS/ECS | CPUUtilization (%) | Average | 4.689 |
| tracking-api | AWS/ECS | MemoryUtilization (%) | Average | 8.209 |
| tracking-worker | AWS/ECS | CPUUtilization (%) | Average | 4.941 |
| tracking-worker | AWS/ECS | MemoryUtilization (%) | Average | 8.943 |
| carrier | AWS/ECS | CPUUtilization (%) | Average | 4.951 |
| carrier | AWS/ECS | MemoryUtilization (%) | Average | 4.613 |
| carrier-worker | AWS/ECS | CPUUtilization (%) | Average | 0.517 |
| carrier-worker | AWS/ECS | MemoryUtilization (%) | Average | 9.527 |
| ALB | AWS/ApplicationELB | RequestCount | Sum per 5 min | 3.000 |
| ALB | AWS/ApplicationELB | TargetResponseTime (s) | Average | 0.001 |
| ALB | AWS/ApplicationELB | HTTPCode_Target_5XX_Count | Sum per 5 min | no data |
| shiphub-queue | AWS/SQS | NumberOfMessagesSent | Sum per 5 min | 0.667 |
| shiphub-queue | AWS/SQS | ApproximateNumberOfMessagesVisible | Average | 0.000 |
| shiphub-queue | AWS/SQS | ApproximateAgeOfOldestMessage (s) | Average | 0.067 |
| tracking-result-queue | AWS/SQS | NumberOfMessagesSent | Sum per 5 min | 0.667 |
| tracking-result-queue | AWS/SQS | ApproximateNumberOfMessagesVisible | Average | 0.000 |
| tracking-result-queue | AWS/SQS | ApproximateAgeOfOldestMessage (s) | Average | 0.000 |

"no data" = AWS published nothing in the window (for example no 5XX at all).

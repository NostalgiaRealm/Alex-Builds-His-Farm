// Linux-only test harness. Suspend one explicitly selected owned worker thread.
// No code/register/memory changes, global scheduler settings, or SIGSTOP groups.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ptrace.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
static volatile sig_atomic_t done;
static void stop(int sig){(void)sig;done=1;}
static uint64_t now(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return (uint64_t)t.tv_sec*1000000000+t.tv_nsec;}
// schedstat first field is cumulative CPU execution nanoseconds for this TID.
// Linux encoded thread clocks reject cross-process reads with EINVAL.
static uint64_t cpu(pid_t tid){static int fd=-1;char b[128];if(fd<0){snprintf(b,sizeof b,"/proc/%d/schedstat",tid);fd=open(b,O_RDONLY|O_CLOEXEC);}ssize_t n=fd<0?-1:pread(fd,b,sizeof b-1,0);if(n<=0){perror("thread schedstat");exit(6);}b[n]=0;return strtoull(b,NULL,10);}
static void until(uint64_t end){struct timespec t={end/1000000000,end%1000000000};while(!done&&clock_nanosleep(CLOCK_MONOTONIC,TIMER_ABSTIME,&t,NULL)==EINTR){}}
static int waitstop(pid_t tid){int s;while(waitpid(tid,&s,__WALL)<0){if(errno==EINTR)continue;return -1;}return WIFSTOPPED(s)?s:-1;}
int main(int argc,char**argv){
 if(argc!=5){fprintf(stderr,"usage: thread-throttle RENDERER_PID WORKER_TID RATE RUN_MICROSECONDS\n");return 2;}
 pid_t pid=atoi(argv[1]),tid=atoi(argv[2]);double rate=atof(argv[3]);uint64_t quantum=strtoull(argv[4],NULL,10)*1000;
 if(pid<2||tid<2||pid==tid||rate<1||rate>64||quantum<50000||quantum>5000000)return 2;
 char p[128],name[64];snprintf(p,sizeof p,"/proc/%d/task/%d/comm",pid,tid);struct stat st;if(stat(p,&st)||st.st_uid!=getuid()){perror("worker owner");return 3;}
 FILE*f=fopen(p,"r");if(!f||!fgets(name,sizeof name,f)){perror("worker name");return 3;}fclose(f);
 if(strncmp(name,"DedicatedWorker",15)){fprintf(stderr,"Refusing non-DedicatedWorker thread: %s",name);return 3;}
 signal(SIGINT,stop);signal(SIGTERM,stop);signal(SIGHUP,stop);
 if(ptrace(PTRACE_SEIZE,tid,0,0)){perror("PTRACE_SEIZE");return 4;}
 fprintf(stdout,"{\"ready\":true,\"renderer_pid\":%d,\"worker_tid\":%d,\"rate\":%.6f,\"run_us\":%llu}\n",pid,tid,rate,(unsigned long long)(quantum/1000));fflush(stdout);
 uint64_t cycles=0,running=0,stopped=0,total_cpu=0,start=now(),resume=start,last_cpu=cpu(tid);int is_stopped=0,failed=0;double debt=0;
 while(!done){
  until(resume+quantum);if(done)break;
  if(ptrace(PTRACE_INTERRUPT,tid,0,0)){perror("PTRACE_INTERRUPT");failed=1;break;}
  int status=waitstop(tid);if(status<0){failed=1;break;}is_stopped=1;
  // Preserve genuine signal-delivery stops; our interrupt is PTRACE_EVENT_STOP.
  int deliver=((unsigned)status>>16)==PTRACE_EVENT_STOP?0:WSTOPSIG(status);
  uint64_t halted=now(),run=halted-resume,current_cpu=cpu(tid),used_cpu=current_cpu-last_cpu;last_cpu=current_cpu;running+=run;total_cpu+=used_cpu;
  // Charge busy CPU only. Time already blocked/descheduled counts as slowdown;
  // real sleeps must not acquire an extra factor-of-eight delay.
  debt+=used_cpu*rate-run;
  if(debt>0){until(halted+(uint64_t)debt);uint64_t pause=now()-halted;stopped+=pause;debt-=pause;}
  else debt=0; // Never bank idle time against a later independent busy burst.
  if(ptrace(PTRACE_CONT,tid,0,deliver)){perror("PTRACE_CONT");failed=1;break;}is_stopped=0;resume=now();cycles++;
 }
 if(!is_stopped&&ptrace(PTRACE_INTERRUPT,tid,0,0)==0)is_stopped=waitstop(tid)>=0;
 if(is_stopped&&ptrace(PTRACE_DETACH,tid,0,0)){perror("PTRACE_DETACH");failed=1;}
 fprintf(stdout,"{\"stopped\":true,\"cycles\":%llu,\"elapsed_ms\":%.3f,\"running_ms\":%.3f,\"cpu_ms\":%.3f,\"suspended_ms\":%.3f,\"failed\":%s}\n",(unsigned long long)cycles,(now()-start)/1e6,running/1e6,total_cpu/1e6,stopped/1e6,failed?"true":"false");
 return failed?5:0;
}

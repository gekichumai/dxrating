FROM node:26.14.0-bookworm

# Install common dev tools and native build dependencies for sharp, canvas, bcrypt
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    wget \
    sudo \
    zsh \
    python3 \
    make \
    g++ \
    libcairo2-dev \
    libjpeg-dev \
    libpango1.0-dev \
    libgif-dev \
    && rm -rf /var/lib/apt/lists/*

# Create a non-root user matching devcontainer conventions
ARG USERNAME=node
RUN echo "$USERNAME ALL=(ALL) NOPASSWD:ALL" >> /etc/sudoers.d/$USERNAME

RUN npm install -g pnpm@12.24.0

USER $USERNAME
